import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
};

export const SESSION_STATES = [
  'AWAITING_PAYMENT',
  'AUTHORIZED',
  'STARTING',
  'CHARGING',
  'STOPPING',
  'SETTLING',
  'COMPLETED',
  'START_FAILED',
  'CANCELLED',
  'PAYMENT_EXPIRED',
  'DISPUTED',
] as const;
export type SessionState = (typeof SESSION_STATES)[number];

export const sessionState = pgEnum('charging_session_state', SESSION_STATES);

/** Quem autorizou a sessão a começar. PIX chega na etapa 3. */
export const AUTHORIZATION_SOURCES = ['PIX', 'TEST_NO_PAYMENT'] as const;
export type AuthorizationSource = (typeof AUTHORIZATION_SOURCES)[number];
export const authorizationSource = pgEnum('session_authorization_source', AUTHORIZATION_SOURCES);

export const INBOX_STATUSES = ['PENDING', 'PROCESSED', 'IGNORED', 'FAILED'] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];
export const inboxStatus = pgEnum('csms_inbox_status', INBOX_STATUSES);

export const chargingStations = pgTable('charging_stations', {
  id: uuid().primaryKey().defaultRandom(),
  ocppIdentity: text().notNull().unique(),
  protocol: text().notNull(),
  csmsSubscriptionId: integer(),
  subscriptionCheckedAt: timestamp({ withTimezone: true }),
  online: boolean().notNull().default(false),
  connectionChangedAt: timestamp({ withTimezone: true }),
  lastMessageAt: timestamp({ withTimezone: true }),
  lastBootAt: timestamp({ withTimezone: true }),
  vendor: text(),
  model: text(),
  serialNumber: text(),
  firmwareVersion: text(),
  ...timestamps,
});

export const connectors = pgTable(
  'connectors',
  {
    id: uuid().primaryKey().defaultRandom(),
    stationId: uuid()
      .notNull()
      .references(() => chargingStations.id),
    connectorId: integer().notNull(),
    status: text(),
    errorCode: text(),
    statusAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('connectors_station_connector_uq').on(t.stationId, t.connectorId)],
);

export const ACTIVE_SESSION_STATES = ['AUTHORIZED', 'STARTING', 'CHARGING', 'STOPPING'] as const;

export const chargingSessions = pgTable(
  'charging_sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    stationId: uuid()
      .notNull()
      .references(() => chargingStations.id),
    connectorId: integer().notNull(),
    state: sessionState().notNull(),
    authorizationSource: authorizationSource().notNull(),
    idempotencyKey: text().notNull().unique(),
    requestFingerprint: text().notNull(),
    /** idTag OCPP de uso único, criado no CitrineOS só para esta sessão. */
    idTag: text().notNull().unique(),
    idTagBlockedAt: timestamp({ withTimezone: true }),
    csmsTransactionId: text(),
    startRequestedAt: timestamp({ withTimezone: true }),
    startDeadlineAt: timestamp({ withTimezone: true }),
    startFailureReason: text(),
    stopRequestedAt: timestamp({ withTimezone: true }),
    startedAt: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
    meterStartWh: bigint({ mode: 'number' }),
    meterStopWh: bigint({ mode: 'number' }),
    lastMeterWh: bigint({ mode: 'number' }),
    lastMeterAt: timestamp({ withTimezone: true }),
    energyWh: bigint({ mode: 'number' }),
    stopReason: text(),
    /** Partida que o carregador confirmou depois de a sessão já ter falhado. */
    lateStart: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('charging_sessions_active_connector_uq')
      .on(t.stationId, t.connectorId)
      .where(sql`${t.state} in ('AUTHORIZED', 'STARTING', 'CHARGING', 'STOPPING')`),
    uniqueIndex('charging_sessions_csms_tx_uq').on(t.stationId, t.csmsTransactionId),
    index('charging_sessions_state_idx').on(t.state),
  ],
);

export const sessionTransitions = pgTable(
  'session_transitions',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    sessionId: uuid()
      .notNull()
      .references(() => chargingSessions.id),
    fromState: sessionState(),
    toState: sessionState().notNull(),
    reason: text(),
    source: text().notNull(),
    inboxEventId: bigint({ mode: 'number' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('session_transitions_session_idx').on(t.sessionId)],
);

export const meterReadings = pgTable(
  'meter_readings',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    sessionId: uuid()
      .notNull()
      .references(() => chargingSessions.id),
    measuredAt: timestamp({ withTimezone: true }).notNull(),
    measurand: text().notNull(),
    phase: text(),
    unit: text(),
    context: text(),
    value: text().notNull(),
    inboxEventId: bigint({ mode: 'number' }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('meter_readings_session_idx').on(t.sessionId, t.measuredAt)],
);

/**
 * Inbox dos eventos do CitrineOS. Cada quadro OCPP-J chega uma vez por
 * direção; a chave de deduplicação garante processamento único mesmo com
 * entregas repetidas.
 */
export const csmsInbox = pgTable(
  'csms_inbox',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    dedupKey: text().notNull().unique(),
    stationIdentity: text().notNull(),
    event: text().notNull(),
    origin: text(),
    messageId: text(),
    frameType: smallint(),
    action: text(),
    payload: jsonb(),
    raw: jsonb().notNull(),
    csmsTimestamp: timestamp({ withTimezone: true }),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    status: inboxStatus().notNull().default('PENDING'),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastError: text(),
    processedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('csms_inbox_pending_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'PENDING'`),
    index('csms_inbox_pair_idx').on(t.stationIdentity, t.messageId),
  ],
);

/** Trilha de auditoria. Só aceita INSERT (gatilho na migração). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    actorType: text().notNull(),
    actorId: text(),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text(),
    data: jsonb(),
  },
  (t) => [index('audit_log_entity_idx').on(t.entityType, t.entityId)],
);

export type ChargingStation = typeof chargingStations.$inferSelect;
export type ChargingSession = typeof chargingSessions.$inferSelect;
export type InboxRow = typeof csmsInbox.$inferSelect;
