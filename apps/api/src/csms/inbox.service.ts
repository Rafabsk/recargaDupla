// Inbox dos eventos do CitrineOS: grava cada quadro uma única vez e o
// processa sob o lock do carregador. Eventos que dependem de outro ainda não
// recebido (o par de um CALL, ou a sessão de uma transação) ficam PENDING e
// são tentados de novo com espera crescente. Ver docs/adr/0002 e 0005.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, lte, ne, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { DATABASE, type Database, type Tx } from '../db/database.js';
import { lockStation } from '../db/locks.js';
import {
  chargingSessions,
  chargingStations,
  connectors,
  csmsInbox,
  meterReadings,
  type ChargingStation,
  type InboxRow,
} from '../db/schema.js';
import { SessionEffectsService } from '../sessions/session-effects.service.js';
import {
  SessionLifecycleService,
  type ChangeContext,
  type SessionEffect,
} from '../sessions/session-lifecycle.service.js';
import {
  bootNotificationReq,
  energyRegisterWh,
  meterValuesReq,
  remoteCommandConf,
  remoteStartTransactionReq,
  remoteStopTransactionReq,
  startTransactionConf,
  startTransactionReq,
  statusNotificationReq,
  stopTransactionReq,
} from './ocpp16/messages.js';
import type { NormalizedEvent } from './webhook-event.js';
import { notifyStation } from '../monitoring/events.js';

type Outcome =
  | { status: 'PROCESSED' | 'IGNORED'; note?: string; effects?: SessionEffect[] }
  | { status: 'WAIT'; note: string };

const MAX_BACKOFF_MS = 60_000;

@Injectable()
export class InboxService {
  private readonly logger = new Logger('CsmsInbox');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SessionLifecycleService) private readonly lifecycle: SessionLifecycleService,
    @Inject(SessionEffectsService) private readonly effects: SessionEffectsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Grava o evento. Devolve o id da linha nova, ou null se já existia. */
  async ingest(event: NormalizedEvent, receivedAt: Date): Promise<number | null> {
    const values: typeof csmsInbox.$inferInsert =
      event.kind === 'connection'
        ? {
            dedupKey: event.dedupKey,
            stationIdentity: event.station,
            event: event.connected ? 'connected' : 'closed',
            raw: event.raw,
            receivedAt,
          }
        : {
            dedupKey: event.dedupKey,
            stationIdentity: event.station,
            event: 'message',
            origin: event.origin,
            messageId: event.messageId,
            frameType: event.frameType,
            action: event.action,
            payload: event.payload,
            raw: event.raw,
            csmsTimestamp: event.csmsTimestamp,
            receivedAt,
          };
    const [row] = await this.db
      .insert(csmsInbox)
      .values(values)
      .onConflictDoNothing({ target: csmsInbox.dedupKey })
      .returning({ id: csmsInbox.id });
    return row?.id ?? null;
  }

  /** Processa uma linha PENDING. Seguro para chamadas concorrentes. */
  async process(id: number): Promise<void> {
    let station: string | undefined;
    let effects: SessionEffect[] = [];
    let processed = false;
    try {
      await this.db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(csmsInbox)
          .where(and(eq(csmsInbox.id, id), eq(csmsInbox.status, 'PENDING')))
          .for('update', { skipLocked: true });
        if (!row) return;
        station = row.stationIdentity;
        await lockStation(tx, row.stationIdentity);
        const outcome = await this.handle(tx, row);
        if (outcome.status === 'WAIT') {
          await this.postpone(tx, row, outcome.note);
          return;
        }
        await tx
          .update(csmsInbox)
          .set({
            status: outcome.status,
            attempts: row.attempts + 1,
            lastError: outcome.note ?? null,
            processedAt: new Date(),
          })
          .where(eq(csmsInbox.id, row.id));
        effects = outcome.effects ?? [];
        processed = true;
      });
    } catch (err) {
      await this.recordFailure(id, err);
      return;
    }
    if (effects.length > 0) await this.effects.run(effects);
    // Um evento novo pode destravar outros que esperavam por ele.
    if (processed && station) await this.processPendingFor(station, id);
  }

  /** Reprocessa as linhas PENDING vencidas (usado pela reconciliação). */
  async processDue(limit = 500): Promise<number> {
    const due = await this.db
      .select({ id: csmsInbox.id })
      .from(csmsInbox)
      .where(and(eq(csmsInbox.status, 'PENDING'), lte(csmsInbox.nextAttemptAt, new Date())))
      .orderBy(asc(csmsInbox.id))
      .limit(limit);
    for (const { id } of due) await this.process(id);
    return due.length;
  }

  private async processPendingFor(station: string, exceptId: number): Promise<void> {
    const pending = await this.db
      .select({ id: csmsInbox.id })
      .from(csmsInbox)
      .where(
        and(
          eq(csmsInbox.stationIdentity, station),
          eq(csmsInbox.status, 'PENDING'),
          ne(csmsInbox.id, exceptId),
          // Só os que já esperaram ao menos uma vez; os novos têm seu próprio processamento.
          sql`${csmsInbox.attempts} > 0`,
        ),
      )
      .orderBy(asc(csmsInbox.id))
      .limit(50);
    for (const { id } of pending) await this.process(id);
  }

  private async postpone(tx: Tx, row: InboxRow, note: string): Promise<void> {
    const attempts = row.attempts + 1;
    if (attempts >= this.config.INBOX_MAX_ATTEMPTS) {
      await tx
        .update(csmsInbox)
        .set({
          status: 'IGNORED',
          attempts,
          lastError: `desistência: ${note}`,
          processedAt: new Date(),
        })
        .where(eq(csmsInbox.id, row.id));
      await this.audit.record(
        {
          actorType: 'csms',
          action: 'csms.evento_sem_correspondencia',
          entityType: 'csms_inbox',
          entityId: String(row.id),
          data: { station: row.stationIdentity, action: row.action, note },
        },
        tx,
      );
      return;
    }
    const delay = Math.min(MAX_BACKOFF_MS, 500 * 2 ** Math.min(attempts, 10));
    await tx
      .update(csmsInbox)
      .set({ attempts, lastError: note, nextAttemptAt: new Date(Date.now() + delay) })
      .where(eq(csmsInbox.id, row.id));
  }

  private async recordFailure(id: number, err: unknown): Promise<void> {
    const message = err instanceof Error ? err.message : String(err);
    this.logger.error(`Falha ao processar evento ${id} do CSMS: ${message}`);
    try {
      const [row] = await this.db.select().from(csmsInbox).where(eq(csmsInbox.id, id));
      if (!row || row.status !== 'PENDING') return;
      const attempts = row.attempts + 1;
      const failed = attempts >= this.config.INBOX_MAX_ATTEMPTS;
      await this.db
        .update(csmsInbox)
        .set({
          attempts,
          lastError: message.slice(0, 2000),
          status: failed ? 'FAILED' : 'PENDING',
          nextAttemptAt: new Date(
            Date.now() + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempts, 10)),
          ),
        })
        .where(eq(csmsInbox.id, id));
      if (failed) {
        await this.audit.record({
          actorType: 'csms',
          action: 'csms.evento_falhou',
          entityType: 'csms_inbox',
          entityId: String(id),
          data: { error: message.slice(0, 2000) },
        });
      }
    } catch (inner) {
      this.logger.error(`Falha ao registrar erro do evento ${id}: ${String(inner)}`);
    }
  }

  private async handle(tx: Tx, row: InboxRow): Promise<Outcome> {
    const [station] = await tx
      .select()
      .from(chargingStations)
      .where(eq(chargingStations.ocppIdentity, row.stationIdentity));
    if (!station) return { status: 'IGNORED', note: 'carregador não cadastrado no backend' };

    if (row.event !== 'message') return this.handleConnection(tx, station, row);

    if (row.origin === 'cs') {
      await tx
        .update(chargingStations)
        .set({ lastMessageAt: row.csmsTimestamp ?? row.receivedAt, communicationLostAt: null })
        .where(eq(chargingStations.id, station.id));
      if (station.communicationLostAt) {
        await this.audit.record(
          {
            actorType: 'csms',
            action: 'station.comunicacao_restabelecida',
            entityType: 'charging_station',
            entityId: station.id,
            data: { semComunicacaoDesde: station.communicationLostAt.toISOString() },
          },
          tx,
        );
        await notifyStation(tx, station.id, 'station');
      }
    }
    const ctx: ChangeContext = { source: 'csms', inboxEventId: row.id };
    const key = `${row.origin}/${row.frameType}/${row.action ?? '?'}`;
    switch (key) {
      case 'cs/2/BootNotification':
        return this.onBoot(tx, station, row);
      case 'cs/2/StatusNotification':
        return this.onStatus(tx, station, row);
      case 'cs/2/StartTransaction':
        // Tratado junto com a resposta do CSMS, que traz o transactionId.
        return { status: 'PROCESSED', note: 'aguarda a resposta do CSMS' };
      case 'csms/3/StartTransaction':
        return this.onStartTransactionResult(tx, station, row, ctx);
      case 'cs/2/MeterValues':
        return this.onMeterValues(tx, station, row);
      case 'cs/2/StopTransaction':
        return this.onStopTransaction(tx, station, row, ctx);
      case 'cs/3/RemoteStartTransaction':
      case 'cs/4/RemoteStartTransaction':
        return this.onRemoteStartResult(tx, station, row, ctx);
      case 'cs/3/RemoteStopTransaction':
      case 'cs/4/RemoteStopTransaction':
        return this.onRemoteStopResult(tx, station, row, ctx);
      default:
        return { status: 'IGNORED', note: `sem tratamento para ${key}` };
    }
  }

  private async handleConnection(
    tx: Tx,
    station: ChargingStation,
    row: InboxRow,
  ): Promise<Outcome> {
    // Só aplica se for mais recente que a última mudança registrada.
    const online = row.event === 'connected';
    const updated = await tx
      .update(chargingStations)
      .set({
        online,
        connectionChangedAt: row.receivedAt,
        // Conectar conta como comunicação; desconectar já é "offline".
        communicationLostAt: null,
        lastMessageAt: online ? row.receivedAt : station.lastMessageAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(chargingStations.id, station.id),
          sql`(${chargingStations.connectionChangedAt} is null or ${chargingStations.connectionChangedAt} <= ${row.receivedAt})`,
        ),
      )
      .returning({ id: chargingStations.id });
    if (updated.length === 0) return { status: 'IGNORED', note: 'evento de conexão antigo' };
    await notifyStation(tx, station.id, 'station');
    return { status: 'PROCESSED' };
  }

  private async onBoot(tx: Tx, station: ChargingStation, row: InboxRow): Promise<Outcome> {
    const boot = bootNotificationReq.parse(row.payload);
    await tx
      .update(chargingStations)
      .set({
        vendor: boot.chargePointVendor,
        model: boot.chargePointModel,
        serialNumber: boot.chargePointSerialNumber ?? null,
        firmwareVersion: boot.firmwareVersion ?? null,
        lastBootAt: row.csmsTimestamp ?? row.receivedAt,
        updatedAt: new Date(),
      })
      .where(eq(chargingStations.id, station.id));
    await notifyStation(tx, station.id, 'station');
    return { status: 'PROCESSED' };
  }

  private async onStatus(tx: Tx, station: ChargingStation, row: InboxRow): Promise<Outcome> {
    const status = statusNotificationReq.parse(row.payload);
    if (status.connectorId === 0) return { status: 'PROCESSED', note: 'status do carregador' };
    const at = status.timestamp ?? row.csmsTimestamp ?? row.receivedAt;
    const updated = await tx
      .update(connectors)
      .set({
        status: status.status,
        errorCode: status.errorCode,
        statusAt: at,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(connectors.stationId, station.id),
          eq(connectors.connectorId, status.connectorId),
          sql`(${connectors.statusAt} is null or ${connectors.statusAt} <= ${at})`,
        ),
      )
      .returning({ id: connectors.id });
    if (updated.length === 0)
      return { status: 'IGNORED', note: 'conector desconhecido ou status antigo' };
    await notifyStation(tx, station.id, 'connector');
    return { status: 'PROCESSED' };
  }

  private async partner(tx: Tx, row: InboxRow, origin: 'cs' | 'csms', frameType: number) {
    const [found] = await tx
      .select()
      .from(csmsInbox)
      .where(
        and(
          eq(csmsInbox.stationIdentity, row.stationIdentity),
          eq(csmsInbox.messageId, row.messageId!),
          eq(csmsInbox.origin, origin),
          eq(csmsInbox.frameType, frameType),
        ),
      );
    return found;
  }

  private async onStartTransactionResult(
    tx: Tx,
    station: ChargingStation,
    row: InboxRow,
    ctx: ChangeContext,
  ): Promise<Outcome> {
    const call = await this.partner(tx, row, 'cs', 2);
    if (!call) return { status: 'WAIT', note: 'StartTransaction do carregador ainda não recebido' };
    const req = startTransactionReq.parse(call.payload);
    const conf = startTransactionConf.parse(row.payload);
    const session = await this.lifecycle.findByIdTag(tx, station.id, req.idTag);
    if (!session) {
      await this.lifecycle.anomaly(tx, ctx, 'csms.transacao_sem_sessao', null, {
        station: station.ocppIdentity,
        transactionId: conf.transactionId,
        connectorId: req.connectorId,
      });
      return { status: 'IGNORED', note: 'idTag não pertence a nenhuma sessão' };
    }
    const effects = await this.lifecycle.onTransactionStarted(
      tx,
      session,
      {
        ocppIdentity: station.ocppIdentity,
        transactionId: String(conf.transactionId),
        connectorId: req.connectorId,
        meterStartWh: req.meterStart,
        startedAt: req.timestamp,
        accepted: conf.idTagInfo.status === 'Accepted',
        idTagStatus: conf.idTagInfo.status,
      },
      ctx,
    );
    return { status: 'PROCESSED', effects };
  }

  private async onMeterValues(tx: Tx, station: ChargingStation, row: InboxRow): Promise<Outcome> {
    const req = meterValuesReq.parse(row.payload);
    if (req.transactionId === undefined)
      return { status: 'IGNORED', note: 'leitura fora de transação' };
    const session = await this.lifecycle.findByTransaction(
      tx,
      station.id,
      String(req.transactionId),
    );
    if (!session)
      return { status: 'WAIT', note: `transação ${req.transactionId} ainda sem sessão` };

    const readings = req.meterValue.flatMap((mv) =>
      mv.sampledValue.map((sv) => ({
        sessionId: session.id,
        measuredAt: mv.timestamp,
        measurand: sv.measurand ?? 'Energy.Active.Import.Register',
        phase: sv.phase ?? null,
        unit: sv.unit ?? null,
        context: sv.context ?? null,
        value: sv.value,
        inboxEventId: row.id,
      })),
    );
    if (readings.length > 0) await tx.insert(meterReadings).values(readings);

    let latest: { wh: number; at: Date } | undefined;
    for (const mv of req.meterValue) {
      const wh = energyRegisterWh(mv);
      if (wh !== undefined && (!latest || mv.timestamp >= latest.at))
        latest = { wh, at: mv.timestamp };
    }
    if (
      latest &&
      session.endedAt === null &&
      (!session.lastMeterAt || latest.at > session.lastMeterAt)
    ) {
      await tx
        .update(chargingSessions)
        .set({ lastMeterWh: latest.wh, lastMeterAt: latest.at, updatedAt: new Date() })
        .where(eq(chargingSessions.id, session.id));
      await notifyStation(tx, station.id, 'session', session.id);
    }
    return { status: 'PROCESSED' };
  }

  private async onStopTransaction(
    tx: Tx,
    station: ChargingStation,
    row: InboxRow,
    ctx: ChangeContext,
  ): Promise<Outcome> {
    const req = stopTransactionReq.parse(row.payload);
    const session = await this.lifecycle.findByTransaction(
      tx,
      station.id,
      String(req.transactionId),
    );
    if (!session)
      return { status: 'WAIT', note: `transação ${req.transactionId} ainda sem sessão` };
    const effects = await this.lifecycle.onTransactionStopped(
      tx,
      session,
      { meterStopWh: req.meterStop, endedAt: req.timestamp, reason: req.reason ?? 'Local' },
      ctx,
    );
    return { status: 'PROCESSED', effects };
  }

  private async onRemoteStartResult(
    tx: Tx,
    station: ChargingStation,
    row: InboxRow,
    ctx: ChangeContext,
  ): Promise<Outcome> {
    const call = await this.partner(tx, row, 'csms', 2);
    if (!call) return { status: 'WAIT', note: 'RemoteStartTransaction enviado ainda não recebido' };
    const req = remoteStartTransactionReq.parse(call.payload);
    const session = await this.lifecycle.findByIdTag(tx, station.id, req.idTag);
    if (!session) return { status: 'IGNORED', note: 'comando não pertence a nenhuma sessão' };

    const accepted =
      row.frameType === 3 && remoteCommandConf.parse(row.payload).status === 'Accepted';
    if (accepted) {
      await this.audit.record(
        {
          actorType: 'csms',
          action: 'csms.remote_start_aceito',
          entityType: 'charging_session',
          entityId: session.id,
          data: { inboxEventId: row.id },
        },
        tx,
      );
      return { status: 'PROCESSED' };
    }
    const reason = row.frameType === 4 ? 'CARREGADOR_ERRO_NO_COMANDO' : 'CARREGADOR_RECUSOU';
    const effects = await this.lifecycle.failStart(tx, session, reason, ctx);
    return { status: 'PROCESSED', effects };
  }

  private async onRemoteStopResult(
    tx: Tx,
    station: ChargingStation,
    row: InboxRow,
    ctx: ChangeContext,
  ): Promise<Outcome> {
    const call = await this.partner(tx, row, 'csms', 2);
    if (!call) return { status: 'WAIT', note: 'RemoteStopTransaction enviado ainda não recebido' };
    const req = remoteStopTransactionReq.parse(call.payload);
    const session = await this.lifecycle.findByTransaction(
      tx,
      station.id,
      String(req.transactionId),
    );
    if (!session) return { status: 'IGNORED', note: 'comando não pertence a nenhuma sessão' };
    const accepted =
      row.frameType === 3 && remoteCommandConf.parse(row.payload).status === 'Accepted';
    await this.audit.record(
      {
        actorType: 'csms',
        action: accepted ? 'csms.remote_stop_aceito' : 'csms.remote_stop_recusado',
        entityType: 'charging_session',
        entityId: session.id,
        data: { transactionId: String(req.transactionId), inboxEventId: ctx.inboxEventId },
      },
      tx,
    );
    return { status: 'PROCESSED' };
  }
}
