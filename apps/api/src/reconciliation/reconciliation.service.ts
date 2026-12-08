// Reconciliação periódica com o CSMS. Cobre o que os webhooks não garantem
// (entrega sem retentativa): eventos perdidos, backend fora do ar, prazos de
// partida, paradas não confirmadas, idTags não bloqueados e assinaturas de
// eventos ausentes. Uma instância por vez (lock consultivo no PostgreSQL).
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { notifyStation } from '../monitoring/events.js';
import type pg from 'pg';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { CSMS_PORT, type CsmsPort, type CsmsTransaction } from '../csms/csms.port.js';
import { InboxService } from '../csms/inbox.service.js';
import { DATABASE, PG_POOL, type Database } from '../db/database.js';
import { lockStation } from '../db/locks.js';
import { chargingSessions, chargingStations, type ChargingSession } from '../db/schema.js';
import { SessionEffectsService } from '../sessions/session-effects.service.js';
import {
  SessionLifecycleService,
  type SessionEffect,
} from '../sessions/session-lifecycle.service.js';
import { TERMINAL_STATES } from '../sessions/state-machine.js';
import { StationsService } from '../stations/stations.service.js';

const RECONCILIATION_LOCK_KEY = 7_204_351_001;
const AUTHORIZED_GRACE_MS = 30_000;
const ctx = { source: 'reconciliation' as const };

@Injectable()
export class ReconciliationService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Reconciliation');
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private stopped = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(PG_POOL) private readonly pool: pg.Pool,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CSMS_PORT) private readonly csms: CsmsPort,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(SessionLifecycleService) private readonly lifecycle: SessionLifecycleService,
    @Inject(SessionEffectsService) private readonly effects: SessionEffectsService,
    @Inject(StationsService) private readonly stations: StationsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap(): void {
    this.schedule(0);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.runOnce()
        .catch((err: unknown) => this.logger.error(`Ciclo de reconciliação falhou: ${String(err)}`))
        .finally(() => this.schedule(this.config.RECONCILIATION_INTERVAL_SECONDS * 1000));
    }, delayMs);
  }

  /** Um ciclo completo, se nenhuma outra instância estiver rodando. */
  async runOnce(): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        'select pg_try_advisory_lock($1) as locked',
        [RECONCILIATION_LOCK_KEY],
      );
      if (!rows[0]?.locked) return false;
      try {
        await this.inbox.processDue();
        await this.markSilentStations();
        await this.cancelStaleAuthorized();
        await this.checkStartDeadlines();
        await this.checkOpenTransactions();
        await this.blockPendingIdTags();
        await this.checkSubscriptions();
      } finally {
        await client.query('select pg_advisory_unlock($1)', [RECONCILIATION_LOCK_KEY]);
      }
      return true;
    } finally {
      client.release();
    }
  }

  /**
   * Carregador "conectado" que parou de mandar mensagens (heartbeat incluído)
   * além do prazo: marca sem comunicação. A conexão TCP pode demorar a cair.
   */
  private async markSilentStations(): Promise<void> {
    const limit = new Date(Date.now() - this.config.STATION_STALE_SECONDS * 1000);
    const silent = await this.db
      .update(chargingStations)
      .set({ communicationLostAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(chargingStations.online, true),
          isNull(chargingStations.communicationLostAt),
          lt(
            sql`coalesce(${chargingStations.lastMessageAt}, ${chargingStations.connectionChangedAt})`,
            limit,
          ),
        ),
      )
      .returning({ id: chargingStations.id, lastMessageAt: chargingStations.lastMessageAt });
    for (const station of silent) {
      this.logger.warn(
        `Carregador ${station.id} sem comunicação desde ${station.lastMessageAt?.toISOString()}`,
      );
      await this.db.transaction(async (tx) => {
        await this.audit.record(
          {
            actorType: 'reconciliation',
            action: 'station.sem_comunicacao',
            entityType: 'charging_station',
            entityId: station.id,
            data: { ultimaMensagem: station.lastMessageAt?.toISOString() ?? null },
          },
          tx,
        );
        await notifyStation(tx, station.id, 'station');
      });
    }
  }

  private async cancelStaleAuthorized(): Promise<void> {
    const stale = await this.sessionsWhere(
      and(
        eq(chargingSessions.state, 'AUTHORIZED'),
        lt(chargingSessions.updatedAt, new Date(Date.now() - AUTHORIZED_GRACE_MS)),
      ),
    );
    for (const { session, ocppIdentity } of stale) {
      await this.apply(ocppIdentity, session.id, (tx, s) =>
        this.lifecycle.failStart(tx, s, 'INICIO_NAO_DISPARADO', ctx),
      );
    }
  }

  /** STARTING com prazo vencido: o CSMS registrou uma transação com o idTag? */
  private async checkStartDeadlines(): Promise<void> {
    const expired = await this.sessionsWhere(
      and(eq(chargingSessions.state, 'STARTING'), lt(chargingSessions.startDeadlineAt, new Date())),
    );
    for (const { session, ocppIdentity } of expired) {
      let found: CsmsTransaction | null;
      try {
        found = await this.csms.findTransactionByIdTag(ocppIdentity, session.idTag);
      } catch (err) {
        this.logger.warn(`Sem resposta do CSMS para a sessão ${session.id}: ${String(err)}`);
        continue;
      }
      await this.apply(ocppIdentity, session.id, async (tx, s) => {
        if (s.state !== 'STARTING') return [];
        if (!found) return this.lifecycle.failStart(tx, s, 'TEMPO_ESGOTADO', ctx);
        const effects = await this.lifecycle.onTransactionStarted(
          tx,
          s,
          {
            ocppIdentity,
            transactionId: found.transactionId,
            connectorId: found.connectorId,
            meterStartWh: found.meterStartWh,
            startedAt: found.startedAt,
            accepted: true,
            idTagStatus: 'Accepted',
          },
          ctx,
        );
        if (found.active) return effects;
        const after = await this.lifecycle.lockSession(tx, s.id);
        return [...effects, ...(await this.stopFromCsms(tx, after!, found))];
      });
    }
  }

  /**
   * Sessões com transação aberta: se o CSMS já encerrou, fecha com os dados
   * dele; se seguir ativa e a parada foi pedida, reenvia a parada.
   */
  private async checkOpenTransactions(): Promise<void> {
    const open = await this.sessionsWhere(
      and(
        isNotNull(chargingSessions.csmsTransactionId),
        isNull(chargingSessions.endedAt),
        inArray(chargingSessions.state, ['CHARGING', 'STOPPING', 'START_FAILED', 'CANCELLED']),
      ),
    );
    const retryBefore = new Date(Date.now() - this.config.SESSION_STOP_RETRY_SECONDS * 1000);
    for (const { session, ocppIdentity } of open) {
      let tx: CsmsTransaction | null;
      try {
        tx = await this.csms.getTransaction(ocppIdentity, session.csmsTransactionId!);
      } catch (err) {
        this.logger.warn(`Sem resposta do CSMS para a sessão ${session.id}: ${String(err)}`);
        continue;
      }
      if (!tx) continue;
      if (!tx.active) {
        await this.apply(ocppIdentity, session.id, (dbTx, s) => this.stopFromCsms(dbTx, s, tx));
        continue;
      }
      const wantsStop = session.state !== 'CHARGING';
      const due = !session.stopRequestedAt || session.stopRequestedAt < retryBefore;
      if (wantsStop && due) {
        await this.effects.run([
          {
            type: 'stopTransaction',
            sessionId: session.id,
            ocppIdentity,
            transactionId: session.csmsTransactionId!,
            reason: 'reenvio da reconciliação',
          },
        ]);
      }
    }
  }

  private async stopFromCsms(
    tx: Parameters<Parameters<Database['transaction']>[0]>[0],
    session: ChargingSession,
    csmsTx: CsmsTransaction,
  ): Promise<SessionEffect[]> {
    return this.lifecycle.onTransactionStopped(
      tx,
      session,
      { meterStopWh: csmsTx.meterStopWh, endedAt: csmsTx.endedAt, reason: csmsTx.stopReason },
      ctx,
    );
  }

  private async blockPendingIdTags(): Promise<void> {
    const pending = await this.db
      .select()
      .from(chargingSessions)
      .where(
        and(
          isNull(chargingSessions.idTagBlockedAt),
          or(
            inArray(chargingSessions.state, [...TERMINAL_STATES, 'SETTLING']),
            isNotNull(chargingSessions.endedAt),
          ),
        ),
      )
      .limit(100);
    await this.effects.run(
      pending.map((s) => ({ type: 'blockIdTag' as const, sessionId: s.id, idTag: s.idTag })),
    );
  }

  private async checkSubscriptions(): Promise<void> {
    const before = new Date(Date.now() - this.config.SUBSCRIPTION_CHECK_INTERVAL_SECONDS * 1000);
    const due = await this.db
      .select()
      .from(chargingStations)
      .where(
        or(
          isNull(chargingStations.subscriptionCheckedAt),
          lt(chargingStations.subscriptionCheckedAt, before),
        ),
      )
      .limit(100);
    for (const station of due) {
      try {
        const { created } = await this.stations.ensureSubscription(station);
        if (created)
          this.logger.warn(`Assinatura de eventos recriada para ${station.ocppIdentity}`);
      } catch (err) {
        this.logger.warn(
          `Falha ao verificar assinatura de ${station.ocppIdentity}: ${String(err)}`,
        );
      }
    }
  }

  private async sessionsWhere(where: ReturnType<typeof and>) {
    const rows = await this.db
      .select({ session: chargingSessions, ocppIdentity: chargingStations.ocppIdentity })
      .from(chargingSessions)
      .innerJoin(chargingStations, eq(chargingStations.id, chargingSessions.stationId))
      .where(where)
      .orderBy(chargingSessions.createdAt)
      .limit(200);
    return rows;
  }

  private async apply(
    ocppIdentity: string,
    sessionId: string,
    fn: (
      tx: Parameters<Parameters<Database['transaction']>[0]>[0],
      s: ChargingSession,
    ) => Promise<SessionEffect[]>,
  ): Promise<void> {
    try {
      const effects = await this.db.transaction(async (tx) => {
        await lockStation(tx, ocppIdentity);
        const s = await this.lifecycle.lockSession(tx, sessionId);
        return s ? fn(tx, s) : [];
      });
      await this.effects.run(effects);
    } catch (err) {
      this.logger.error(`Reconciliação da sessão ${sessionId} falhou: ${String(err)}`);
    }
  }
}
