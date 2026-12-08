import { sql } from 'drizzle-orm';
import {
  bigint,
  doublePrecision,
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
import {
  ACTIVE_SESSION_STATES,
  ROLES,
  SESSION_STATES,
  type Role,
  type SessionState,
} from '@recargadupla/contracts';

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
};

export { SESSION_STATES, ROLES, ACTIVE_SESSION_STATES };
export type { SessionState, Role };

export const sessionState = pgEnum('charging_session_state', SESSION_STATES);

/** Quem autorizou a sessão a começar. PIX chega na etapa 3. */
export const AUTHORIZATION_SOURCES = ['PIX', 'TEST_NO_PAYMENT'] as const;
export type AuthorizationSource = (typeof AUTHORIZATION_SOURCES)[number];
export const authorizationSource = pgEnum('session_authorization_source', AUTHORIZATION_SOURCES);

export const INBOX_STATUSES = ['PENDING', 'PROCESSED', 'IGNORED', 'FAILED'] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];
export const inboxStatus = pgEnum('csms_inbox_status', INBOX_STATUSES);

// ---------------------------------------------------------------------------
// Identidade (Better Auth). Nomes de propriedade seguem o modelo do Better Auth;
// as tabelas e colunas seguem a convenção snake_case do banco. Ver ADR 0007.
// ---------------------------------------------------------------------------

export const USER_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  twoFactorEnabled: boolean().notNull().default(false),
  status: text().$type<UserStatus>().notNull().default('ACTIVE'),
  /** Senha definida por um administrador: precisa ser trocada no primeiro acesso. */
  mustChangePassword: boolean().notNull().default(false),
  ...timestamps,
});

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    ...timestamps,
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId)],
);

export const authAccounts = pgTable(
  'auth_accounts',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    ...timestamps,
  },
  (t) => [
    index('auth_accounts_user_idx').on(t.userId),
    uniqueIndex('auth_accounts_provider_uq').on(t.providerId, t.accountId),
  ],
);

export const authVerifications = pgTable(
  'auth_verifications',
  {
    id: uuid().primaryKey().defaultRandom(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index('auth_verifications_identifier_idx').on(t.identifier)],
);

export const authTwoFactors = pgTable(
  'auth_two_factors',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    verified: boolean().default(false),
    failedVerificationCount: integer().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
  },
  (t) => [index('auth_two_factors_user_idx').on(t.userId)],
);

export const authRateLimits = pgTable('auth_rate_limits', {
  id: uuid().primaryKey().defaultRandom(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: 'number' }).notNull(),
});

// ---------------------------------------------------------------------------
// Perfis de acesso e estabelecimentos
// ---------------------------------------------------------------------------

export const roleEnum = pgEnum('user_role', ROLES);

export const MERCHANT_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export type MerchantStatus = (typeof MERCHANT_STATUSES)[number];

export const merchants = pgTable('merchants', {
  id: uuid().primaryKey().defaultRandom(),
  legalName: text().notNull(),
  tradeName: text().notNull(),
  cnpj: text().notNull().unique(),
  status: text().$type<MerchantStatus>().notNull().default('ACTIVE'),
  ...timestamps,
});

export const sites = pgTable(
  'sites',
  {
    id: uuid().primaryKey().defaultRandom(),
    merchantId: uuid()
      .notNull()
      .references(() => merchants.id),
    name: text().notNull(),
    street: text().notNull(),
    number: text().notNull(),
    complement: text(),
    district: text().notNull(),
    city: text().notNull(),
    state: text().notNull(),
    postalCode: text().notNull(),
    latitude: doublePrecision(),
    longitude: doublePrecision(),
    timezone: text().notNull().default('America/Sao_Paulo'),
    ...timestamps,
  },
  (t) => [index('sites_merchant_idx').on(t.merchantId)],
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: roleEnum().notNull(),
    /** Obrigatório nos perfis de estabelecimento; nulo nos da plataforma e no motorista. */
    merchantId: uuid().references(() => merchants.id),
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_roles_uq').on(
      t.userId,
      t.role,
      sql`coalesce(${t.merchantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
    index('user_roles_merchant_idx').on(t.merchantId),
  ],
);

export const chargingStations = pgTable('charging_stations', {
  id: uuid().primaryKey().defaultRandom(),
  ocppIdentity: text().notNull().unique(),
  /** Unidade do estabelecimento. Nulo só em carregadores cadastrados antes da etapa 2. */
  siteId: uuid().references(() => sites.id),
  protocol: text().notNull(),
  csmsSubscriptionId: integer(),
  subscriptionCheckedAt: timestamp({ withTimezone: true }),
  online: boolean().notNull().default(false),
  connectionChangedAt: timestamp({ withTimezone: true }),
  lastMessageAt: timestamp({ withTimezone: true }),
  /** Conectado, mas sem mensagens além do prazo (heartbeat perdido). */
  communicationLostAt: timestamp({ withTimezone: true }),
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
    /** Código opaco impresso no QR do conector. */
    qrCode: text().unique(),
    connectorType: text(),
    maxPowerW: integer(),
    status: text(),
    errorCode: text(),
    statusAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('connectors_station_connector_uq').on(t.stationId, t.connectorId)],
);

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
    /** Usuário que pediu a sessão (sessões de teste pelo painel). */
    requestedByUserId: uuid(),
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
    ip: text(),
    requestId: text(),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text(),
    data: jsonb(),
  },
  (t) => [index('audit_log_entity_idx').on(t.entityType, t.entityId)],
);

export type ChargingStation = typeof chargingStations.$inferSelect;
export type Merchant = typeof merchants.$inferSelect;
export type Site = typeof sites.$inferSelect;
export type User = typeof users.$inferSelect;
export type ChargingSession = typeof chargingSessions.$inferSelect;
export type InboxRow = typeof csmsInbox.$inferSelect;
