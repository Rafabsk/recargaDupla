// Regras de ciclo de vida da sessão de recarga. Toda mudança de estado passa
// por aqui, sempre dentro de uma transação do banco e com o carregador
// travado (lockStation), seja ela disparada pela API, por um evento do CSMS ou
// pela reconciliação.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { AuditService, type AuditActor } from '../audit/audit.service.js';
import type { Tx } from '../db/database.js';
import {
  chargingSessions,
  sessionTransitions,
  type ChargingSession,
  type SessionState,
} from '../db/schema.js';
import { assertTransition } from './state-machine.js';
import { notifyStation } from '../monitoring/events.js';

export type ChangeSource = 'api' | 'csms' | 'reconciliation';

export interface ChangeContext {
  source: ChangeSource;
  inboxEventId?: number | null;
}

/** Efeitos externos que só podem rodar depois do commit. */
export type SessionEffect =
  | { type: 'blockIdTag'; sessionId: string; idTag: string }
  | {
      type: 'stopTransaction';
      sessionId: string;
      ocppIdentity: string;
      transactionId: string;
      reason: string;
    };

export interface TransactionStarted {
  ocppIdentity: string;
  transactionId: string;
  connectorId: number | null;
  meterStartWh: number | null;
  startedAt: Date | null;
  /** O CSMS aceitou o idTag no StartTransaction. */
  accepted: boolean;
  idTagStatus: string;
}

export interface TransactionStopped {
  meterStopWh: number | null;
  endedAt: Date | null;
  reason: string | null;
}

type SessionPatch = Partial<typeof chargingSessions.$inferInsert>;

const ACTOR: Record<ChangeSource, AuditActor> = {
  api: 'user',
  csms: 'csms',
  reconciliation: 'reconciliation',
};

@Injectable()
export class SessionLifecycleService {
  private readonly logger = new Logger('SessionLifecycle');

  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  /** Muda o estado validando a transição e registrando histórico e auditoria. */
  async transition(
    tx: Tx,
    session: ChargingSession,
    to: SessionState,
    ctx: ChangeContext,
    reason: string | null,
    patch: SessionPatch = {},
  ): Promise<ChargingSession> {
    assertTransition(session.state, to);
    const [updated] = await tx
      .update(chargingSessions)
      .set({ ...patch, state: to, updatedAt: new Date() })
      .where(and(eq(chargingSessions.id, session.id), eq(chargingSessions.state, session.state)))
      .returning();
    if (!updated) {
      // Só acontece se alguém mudou o estado sem o lock do carregador.
      throw new Error(`Sessão ${session.id} mudou de estado durante a transição para ${to}`);
    }
    await tx.insert(sessionTransitions).values({
      sessionId: session.id,
      fromState: session.state,
      toState: to,
      reason,
      source: ctx.source,
      inboxEventId: ctx.inboxEventId ?? null,
    });
    await this.audit.record(
      {
        actorType: ACTOR[ctx.source],
        action: 'session.transition',
        entityType: 'charging_session',
        entityId: session.id,
        data: {
          from: session.state,
          to,
          reason,
          inboxEventId: ctx.inboxEventId ?? null,
          ...patchForAudit(patch),
        },
      },
      tx,
    );
    return updated;
  }

  async patch(tx: Tx, session: ChargingSession, patch: SessionPatch): Promise<ChargingSession> {
    const [updated] = await tx
      .update(chargingSessions)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(chargingSessions.id, session.id))
      .returning();
    await notifyStation(tx, session.stationId, 'session', session.id);
    return updated!;
  }

  async anomaly(
    tx: Tx,
    ctx: ChangeContext,
    action: string,
    entityId: string | null,
    data: Record<string, unknown>,
  ): Promise<void> {
    this.logger.warn(`${action} ${entityId ?? ''} ${JSON.stringify(data)}`);
    await this.audit.record(
      {
        actorType: ACTOR[ctx.source],
        action,
        entityType: 'charging_session',
        entityId,
        data: { ...data, inboxEventId: ctx.inboxEventId ?? null },
      },
      tx,
    );
  }

  /** A partida falhou antes de o carregador confirmar a transação. */
  async failStart(
    tx: Tx,
    session: ChargingSession,
    reason: string,
    ctx: ChangeContext,
  ): Promise<SessionEffect[]> {
    if (session.state !== 'STARTING' && session.state !== 'AUTHORIZED') return [];
    if (session.state === 'AUTHORIZED') {
      await this.transition(tx, session, 'CANCELLED', ctx, reason);
    } else {
      await this.transition(tx, session, 'START_FAILED', ctx, reason, {
        startFailureReason: reason,
      });
    }
    return [{ type: 'blockIdTag', sessionId: session.id, idTag: session.idTag }];
  }

  /**
   * O carregador confirmou (ou o CSMS recusou) um StartTransaction com o idTag
   * desta sessão. É o único caminho para CHARGING.
   */
  async onTransactionStarted(
    tx: Tx,
    session: ChargingSession,
    event: TransactionStarted,
    ctx: ChangeContext,
  ): Promise<SessionEffect[]> {
    if (session.csmsTransactionId === event.transactionId) return []; // repetido
    const stop: SessionEffect = {
      type: 'stopTransaction',
      sessionId: session.id,
      ocppIdentity: event.ocppIdentity,
      transactionId: event.transactionId,
      reason: '',
    };

    if (session.csmsTransactionId !== null) {
      // Uma segunda transação com o mesmo idTag de uso único: encerrar.
      await this.anomaly(tx, ctx, 'session.segunda_transacao', session.id, {
        transactionId: event.transactionId,
        existingTransactionId: session.csmsTransactionId,
      });
      return event.accepted ? [{ ...stop, reason: 'segunda transação com o mesmo idTag' }] : [];
    }

    const startData: SessionPatch = {
      csmsTransactionId: event.transactionId,
      meterStartWh: event.meterStartWh,
      lastMeterWh: event.meterStartWh,
      startedAt: event.startedAt,
    };

    if (!event.accepted) {
      if (session.state === 'STARTING') {
        const reason = `IDTAG_${event.idTagStatus.toUpperCase()}`;
        const updated = await this.transition(tx, session, 'START_FAILED', ctx, reason, {
          ...startData,
          startFailureReason: reason,
        });
        return [{ type: 'blockIdTag', sessionId: updated.id, idTag: updated.idTag }];
      }
      await this.patch(tx, session, startData);
      await this.anomaly(tx, ctx, 'session.partida_tardia_recusada', session.id, {
        state: session.state,
        transactionId: event.transactionId,
        idTagStatus: event.idTagStatus,
      });
      return [];
    }

    if (session.state === 'STARTING') {
      await this.transition(tx, session, 'CHARGING', ctx, 'CARREGADOR_CONFIRMOU', startData);
      return [];
    }

    // Partida confirmada depois de a sessão já ter falhado ou sido cancelada:
    // registrar e encerrar a transação no carregador.
    await this.patch(tx, session, { ...startData, lateStart: true });
    await this.anomaly(tx, ctx, 'session.partida_tardia', session.id, {
      state: session.state,
      transactionId: event.transactionId,
    });
    return [{ ...stop, reason: 'partida confirmada depois do fim da sessão' }];
  }

  /** O carregador encerrou a transação (StopTransaction ou dados do CSMS). */
  async onTransactionStopped(
    tx: Tx,
    session: ChargingSession,
    event: TransactionStopped,
    ctx: ChangeContext,
  ): Promise<SessionEffect[]> {
    if (session.endedAt !== null) return []; // repetido
    const energyWh =
      event.meterStopWh !== null && session.meterStartWh !== null
        ? event.meterStopWh - session.meterStartWh
        : null;
    const stopData: SessionPatch = {
      meterStopWh: event.meterStopWh,
      lastMeterWh: event.meterStopWh ?? session.lastMeterWh,
      endedAt: event.endedAt ?? new Date(),
      stopReason: event.reason,
      energyWh,
    };
    const block: SessionEffect = {
      type: 'blockIdTag',
      sessionId: session.id,
      idTag: session.idTag,
    };

    if (session.state === 'CHARGING' || session.state === 'STOPPING') {
      let current = await this.transition(
        tx,
        session,
        'SETTLING',
        ctx,
        event.reason ?? 'FIM',
        stopData,
      );
      if (energyWh === null || energyWh < 0) {
        current = await this.transition(tx, current, 'DISPUTED', ctx, 'LEITURA_INCONSISTENTE');
      } else if (current.authorizationSource === 'TEST_NO_PAYMENT') {
        current = await this.transition(
          tx,
          current,
          'COMPLETED',
          ctx,
          'SEM_COBRANCA_TEST_NO_PAYMENT',
        );
      }
      // Sessões pagas (PIX) ficam em SETTLING até o acerto financeiro (etapa 3).
      return [block];
    }

    // Transação tardia ou recusada que o carregador encerrou: só registrar.
    await this.patch(tx, session, stopData);
    await this.anomaly(tx, ctx, 'session.fim_transacao_fora_de_sessao', session.id, {
      state: session.state,
      transactionId: session.csmsTransactionId,
      energyWh,
      reason: event.reason,
    });
    return session.idTagBlockedAt ? [] : [block];
  }

  async findByIdTag(
    tx: Tx,
    stationId: string,
    idTag: string,
  ): Promise<ChargingSession | undefined> {
    const [row] = await tx
      .select()
      .from(chargingSessions)
      .where(and(eq(chargingSessions.stationId, stationId), eq(chargingSessions.idTag, idTag)));
    return row;
  }

  async findByTransaction(
    tx: Tx,
    stationId: string,
    transactionId: string,
  ): Promise<ChargingSession | undefined> {
    const [row] = await tx
      .select()
      .from(chargingSessions)
      .where(
        and(
          eq(chargingSessions.stationId, stationId),
          eq(chargingSessions.csmsTransactionId, transactionId),
        ),
      );
    return row;
  }

  async lockSession(tx: Tx, sessionId: string): Promise<ChargingSession | undefined> {
    const rows = await tx
      .select()
      .from(chargingSessions)
      .where(eq(chargingSessions.id, sessionId))
      .for('update');
    return rows[0];
  }
}

function patchForAudit(patch: SessionPatch): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'updatedAt') continue;
    out[k] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}
