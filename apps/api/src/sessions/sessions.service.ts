import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { CSMS_PORT, CsmsUnavailableError, type CsmsPort } from '../csms/csms.port.js';
import { DATABASE, type Database } from '../db/database.js';
import { lockStation } from '../db/locks.js';
import {
  chargingSessions,
  chargingStations,
  connectors,
  meterReadings,
  sessionTransitions,
  type ChargingSession,
} from '../db/schema.js';
import { generateIdTag } from './id-tag.js';
import { SessionEffectsService } from './session-effects.service.js';
import { SessionLifecycleService, type SessionEffect } from './session-lifecycle.service.js';

export interface CreateTestSessionRequest {
  ocppIdentity: string;
  connectorId: number;
}

const UNAVAILABLE_CONNECTOR_STATUSES = ['Faulted', 'Unavailable', 'Reserved'];

@Injectable()
export class SessionsService {
  private readonly logger = new Logger('Sessions');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CSMS_PORT) private readonly csms: CsmsPort,
    @Inject(SessionLifecycleService) private readonly lifecycle: SessionLifecycleService,
    @Inject(SessionEffectsService) private readonly effects: SessionEffectsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * Cria e inicia uma sessão no modo TEST_NO_PAYMENT (sem cobrança). Só existe
   * fora de produção; a configuração recusa o modo em produção na partida.
   * Idempotente pela Idempotency-Key.
   */
  async createTestSession(
    req: CreateTestSessionRequest,
    idempotencyKey: string,
  ): Promise<{ session: ChargingSession; created: boolean }> {
    if (!this.config.TEST_NO_PAYMENT_ENABLED || this.config.APP_ENV === 'production') {
      throw new ForbiddenException('Modo TEST_NO_PAYMENT desativado neste ambiente');
    }
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ mode: 'TEST_NO_PAYMENT', s: req.ocppIdentity, c: req.connectorId }))
      .digest('hex');

    const replay = await this.findByIdempotencyKey(idempotencyKey, fingerprint);
    if (replay) return { session: replay, created: false };

    let session: ChargingSession;
    try {
      session = await this.db.transaction(async (tx) => {
        await lockStation(tx, req.ocppIdentity);
        const [station] = await tx
          .select()
          .from(chargingStations)
          .where(eq(chargingStations.ocppIdentity, req.ocppIdentity));
        if (!station) throw new NotFoundException('Carregador não encontrado');
        const [connector] = await tx
          .select()
          .from(connectors)
          .where(
            and(eq(connectors.stationId, station.id), eq(connectors.connectorId, req.connectorId)),
          );
        if (!connector) throw new NotFoundException('Conector não encontrado');
        if (!station.online) throw new ConflictException('Carregador offline');
        if (connector.status && UNAVAILABLE_CONNECTOR_STATUSES.includes(connector.status)) {
          throw new ConflictException(`Conector indisponível (${connector.status})`);
        }

        const [row] = await tx
          .insert(chargingSessions)
          .values({
            stationId: station.id,
            connectorId: req.connectorId,
            state: 'AUTHORIZED',
            authorizationSource: 'TEST_NO_PAYMENT',
            idempotencyKey,
            requestFingerprint: fingerprint,
            idTag: generateIdTag(),
          })
          .returning();
        await tx.insert(sessionTransitions).values({
          sessionId: row!.id,
          fromState: null,
          toState: 'AUTHORIZED',
          reason: 'TEST_NO_PAYMENT',
          source: 'api',
        });
        await this.audit.record(
          {
            actorType: 'internal_api',
            action: 'session.criada',
            entityType: 'charging_session',
            entityId: row!.id,
            data: {
              ocppIdentity: req.ocppIdentity,
              connectorId: req.connectorId,
              authorizationSource: 'TEST_NO_PAYMENT',
              appEnv: this.config.APP_ENV,
            },
          },
          tx,
        );
        return row!;
      });
    } catch (err) {
      const constraint = uniqueViolation(err);
      if (constraint === 'charging_sessions_active_connector_uq') {
        throw new ConflictException('Conector já tem uma sessão em andamento');
      }
      if (constraint === 'charging_sessions_idempotencyKey_unique') {
        const again = await this.findByIdempotencyKey(idempotencyKey, fingerprint);
        if (again) return { session: again, created: false };
      }
      throw err;
    }

    return { session: await this.beginStart(session, req.ocppIdentity), created: true };
  }

  /** Envia o pedido de início. CHARGING só vem com a confirmação do carregador. */
  private async beginStart(
    session: ChargingSession,
    ocppIdentity: string,
  ): Promise<ChargingSession> {
    const ctx = { source: 'api' as const };
    try {
      await this.csms.createSingleUseIdTag(session.idTag);
    } catch (err) {
      this.logger.warn(`Não foi possível criar o idTag da sessão ${session.id}: ${String(err)}`);
      return this.withStationLock(ocppIdentity, session.id, (tx, s) =>
        this.lifecycle.failStart(tx, s, 'FALHA_AO_CRIAR_IDTAG', ctx),
      );
    }

    const now = new Date();
    await this.withStationLock(ocppIdentity, session.id, async (tx, s) => {
      if (s.state !== 'AUTHORIZED') return [];
      await this.lifecycle.transition(tx, s, 'STARTING', ctx, 'COMANDO_SOLICITADO', {
        startRequestedAt: now,
        startDeadlineAt: new Date(now.getTime() + this.config.SESSION_START_TIMEOUT_SECONDS * 1000),
      });
      return [];
    });

    try {
      const dispatch = await this.csms.requestStart({
        ocppIdentity,
        connectorId: session.connectorId,
        idTag: session.idTag,
      });
      await this.audit.record({
        actorType: 'internal_api',
        action: 'csms.remote_start_enviado',
        entityType: 'charging_session',
        entityId: session.id,
        data: { dispatch },
      });
      if (dispatch.status === 'NOT_SENT') {
        return this.withStationLock(ocppIdentity, session.id, (tx, s) =>
          this.lifecycle.failStart(tx, s, 'COMANDO_NAO_ENVIADO', ctx),
        );
      }
    } catch (err) {
      // Resultado desconhecido: o comando pode ter chegado. A sessão fica em
      // STARTING e a reconciliação decide no prazo.
      if (!(err instanceof CsmsUnavailableError)) throw err;
      this.logger.warn(
        `Resultado do RemoteStart da sessão ${session.id} desconhecido: ${err.message}`,
      );
    }
    return this.get(session.id);
  }

  /** Pede o fim da recarga. A sessão só termina com o StopTransaction do carregador. */
  async requestStop(sessionId: string): Promise<ChargingSession> {
    const current = await this.get(sessionId);
    if (current.state === 'STOPPING' || current.endedAt !== null) return current;
    if (current.state !== 'CHARGING') {
      throw new ConflictException(`Sessão em ${current.state} não pode ser encerrada agora`);
    }
    const ocppIdentity = await this.stationIdentity(current.stationId);
    let transactionId: string | null = null;
    await this.withStationLock(ocppIdentity, sessionId, async (tx, s) => {
      if (s.state !== 'CHARGING') return [];
      await this.lifecycle.transition(tx, s, 'STOPPING', { source: 'api' }, 'PARADA_SOLICITADA', {
        stopRequestedAt: new Date(),
      });
      transactionId = s.csmsTransactionId;
      return [];
    });
    if (transactionId) {
      try {
        const dispatch = await this.csms.requestStop({ ocppIdentity, transactionId });
        await this.audit.record({
          actorType: 'internal_api',
          action: 'csms.remote_stop_enviado',
          entityType: 'charging_session',
          entityId: sessionId,
          data: { transactionId, dispatch },
        });
      } catch (err) {
        // A reconciliação reenvia a parada enquanto a transação seguir ativa.
        if (!(err instanceof CsmsUnavailableError)) throw err;
        this.logger.warn(`RemoteStop da sessão ${sessionId} não confirmado: ${err.message}`);
      }
    }
    return this.get(sessionId);
  }

  async get(sessionId: string): Promise<ChargingSession> {
    const [row] = await this.db
      .select()
      .from(chargingSessions)
      .where(eq(chargingSessions.id, sessionId));
    if (!row) throw new NotFoundException('Sessão não encontrada');
    return row;
  }

  async details(sessionId: string) {
    const session = await this.get(sessionId);
    const [station] = await this.db
      .select({ ocppIdentity: chargingStations.ocppIdentity })
      .from(chargingStations)
      .where(eq(chargingStations.id, session.stationId));
    const transitions = await this.db
      .select()
      .from(sessionTransitions)
      .where(eq(sessionTransitions.sessionId, sessionId))
      .orderBy(asc(sessionTransitions.id));
    const readings = await this.db
      .select({ id: meterReadings.id })
      .from(meterReadings)
      .where(eq(meterReadings.sessionId, sessionId));
    return {
      ...session,
      ocppIdentity: station?.ocppIdentity ?? null,
      transitions: transitions.map((t) => ({
        from: t.fromState,
        to: t.toState,
        reason: t.reason,
        source: t.source,
        at: t.createdAt,
      })),
      meterReadingCount: readings.length,
    };
  }

  private async findByIdempotencyKey(
    key: string,
    fingerprint: string,
  ): Promise<ChargingSession | undefined> {
    const [row] = await this.db
      .select()
      .from(chargingSessions)
      .where(eq(chargingSessions.idempotencyKey, key));
    if (!row) return undefined;
    if (row.requestFingerprint !== fingerprint) {
      throw new UnprocessableEntityException('Idempotency-Key já usada com outra requisição');
    }
    return row;
  }

  private async stationIdentity(stationId: string): Promise<string> {
    const [row] = await this.db
      .select({ ocppIdentity: chargingStations.ocppIdentity })
      .from(chargingStations)
      .where(eq(chargingStations.id, stationId));
    if (!row) throw new NotFoundException('Carregador não encontrado');
    return row.ocppIdentity;
  }

  private async withStationLock(
    ocppIdentity: string,
    sessionId: string,
    fn: (
      tx: Parameters<Parameters<Database['transaction']>[0]>[0],
      s: ChargingSession,
    ) => Promise<SessionEffect[]>,
  ): Promise<ChargingSession> {
    const effects = await this.db.transaction(async (tx) => {
      await lockStation(tx, ocppIdentity);
      const s = await this.lifecycle.lockSession(tx, sessionId);
      if (!s) throw new NotFoundException('Sessão não encontrada');
      return fn(tx, s);
    });
    await this.effects.run(effects);
    return this.get(sessionId);
  }
}

function uniqueViolation(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 3 && e; i++) {
    const pgErr = e as { code?: string; constraint?: string; cause?: unknown };
    if (pgErr.code === '23505') return pgErr.constraint;
    e = pgErr.cause;
  }
  return undefined;
}
