// Formato das respostas da API usadas pelo painel.
import type { Connectivity, ConnectorType, Role, SessionState } from '@recargadupla/contracts';

export interface ConnectorView {
  id: string;
  connectorId: number;
  connectorType: ConnectorType | null;
  maxPowerW: number | null;
  status: string | null;
  errorCode: string | null;
  statusAt: string | null;
  qrCode: string | null;
  qrUrl: string | null;
  activeSession: {
    id: string;
    state: SessionState;
    startedAt: string | null;
    energyWh: number | null;
    authorizationSource: string;
  } | null;
}

export interface StationView {
  id: string;
  ocppIdentity: string;
  protocol: string;
  connectivity: Connectivity;
  online: boolean;
  communicationLostAt: string | null;
  lastMessageAt: string | null;
  lastBootAt: string | null;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  firmwareVersion: string | null;
  site: { id: string; name: string; city: string; state: string } | null;
  merchant: { id: string; tradeName: string } | null;
  connectors: ConnectorView[];
}

export interface SessionView {
  id: string;
  stationId: string;
  connectorId: number;
  state: SessionState;
  authorizationSource: string;
  csmsTransactionId: string | null;
  startRequestedAt: string | null;
  stopRequestedAt: string | null;
  lastMeterAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  energyWh: number | null;
  stopReason: string | null;
  startFailureReason: string | null;
  createdAt: string;
  ocppIdentity: string | null;
  siteName?: string | null;
}

export interface SessionDetails extends SessionView {
  transitions: {
    from: string | null;
    to: string;
    reason: string | null;
    source: string;
    at: string;
  }[];
  meterReadingCount: number;
}

export interface Site {
  id: string;
  merchantId: string;
  name: string;
  street: string;
  number: string;
  complement: string | null;
  district: string;
  city: string;
  state: string;
  postalCode: string;
}

export interface Merchant {
  id: string;
  legalName: string;
  tradeName: string;
  cnpj: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  sites?: Site[];
}

export interface UserView {
  id: string;
  name: string;
  email: string;
  status: 'ACTIVE' | 'DISABLED';
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  roles: { role: Role; merchantId: string | null }[];
}
