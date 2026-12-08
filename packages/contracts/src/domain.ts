// Vocabulário do domínio compartilhado entre backend e painéis.

export const ROLES = [
  'DRIVER',
  'MERCHANT_OPERATOR',
  'MERCHANT_FINANCE',
  'PLATFORM_SUPPORT',
  'PLATFORM_FINANCE',
  'PLATFORM_ADMIN',
] as const;
export type Role = (typeof ROLES)[number];

export const PLATFORM_ROLES: readonly Role[] = [
  'PLATFORM_SUPPORT',
  'PLATFORM_FINANCE',
  'PLATFORM_ADMIN',
];
/** Perfis presos a um estabelecimento (exigem merchantId). */
export const MERCHANT_ROLES: readonly Role[] = ['MERCHANT_OPERATOR', 'MERCHANT_FINANCE'];
/** Perfis que usam os painéis web: exigem MFA. */
export const PANEL_ROLES: readonly Role[] = [...PLATFORM_ROLES, ...MERCHANT_ROLES];

export const ROLE_LABELS: Record<Role, string> = {
  DRIVER: 'Motorista',
  MERCHANT_OPERATOR: 'Operador do estabelecimento',
  MERCHANT_FINANCE: 'Gestor financeiro do estabelecimento',
  PLATFORM_SUPPORT: 'Suporte da plataforma',
  PLATFORM_FINANCE: 'Financeiro da plataforma',
  PLATFORM_ADMIN: 'Administrador da plataforma',
};

export const PERMISSIONS = [
  'merchants:read',
  'merchants:write',
  'users:manage',
  'stations:read',
  'stations:write',
  'monitoring:read',
  'sessions:read',
  'sessions:stop',
  'sessions:test',
  'audit:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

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

export const ACTIVE_SESSION_STATES = ['AUTHORIZED', 'STARTING', 'CHARGING', 'STOPPING'] as const;

export const SESSION_STATE_LABELS: Record<SessionState, string> = {
  AWAITING_PAYMENT: 'Aguardando pagamento',
  AUTHORIZED: 'Autorizada',
  STARTING: 'Iniciando',
  CHARGING: 'Carregando',
  STOPPING: 'Encerrando',
  SETTLING: 'Liquidando',
  COMPLETED: 'Concluída',
  START_FAILED: 'Falha ao iniciar',
  CANCELLED: 'Cancelada',
  PAYMENT_EXPIRED: 'Pagamento expirado',
  DISPUTED: 'Em disputa',
};

export const CONNECTOR_TYPES = [
  'TYPE_2',
  'CCS_2',
  'CHADEMO',
  'GBT_AC',
  'GBT_DC',
  'TYPE_1',
] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

export const CONNECTOR_TYPE_LABELS: Record<ConnectorType, string> = {
  TYPE_2: 'Tipo 2 (AC)',
  CCS_2: 'CCS2 (DC)',
  CHADEMO: 'CHAdeMO (DC)',
  GBT_AC: 'GB/T (AC)',
  GBT_DC: 'GB/T (DC)',
  TYPE_1: 'Tipo 1 (AC)',
};

export type Connectivity = 'ONLINE' | 'SEM_COMUNICACAO' | 'OFFLINE';

export const CONNECTIVITY_LABELS: Record<Connectivity, string> = {
  ONLINE: 'Online',
  SEM_COMUNICACAO: 'Sem comunicação',
  OFFLINE: 'Offline',
};

export const UFS = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
] as const;
export type Uf = (typeof UFS)[number];

/** Mudança avisada pelo WebSocket /ws. O painel relê pela API REST. */
export interface LiveEvent {
  type: 'station' | 'connector' | 'session';
  stationId: string;
  merchantId: string | null;
  sessionId?: string | null;
  at: string;
}
export type LiveMessage = LiveEvent | { type: 'hello' | 'resync'; at: string };
