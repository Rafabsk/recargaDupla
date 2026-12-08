// Camada de integração entre o backend e o CSMS. O resto do backend só
// conhece esta interface; o CitrineOS é um adaptador (e o SteVe poderia ser
// outro, se o carregador físico exigir). Ver docs/adr/0004.

export const CSMS_PORT = Symbol('CSMS_PORT');

export type OcppProtocol = 'ocpp1.6';

export interface RegisterStationInput {
  ocppIdentity: string;
  protocol: OcppProtocol;
  connectorIds: number[];
  /** Senha do Security Profile 1 (HTTP Basic) que o carregador usa. */
  password: string;
}

/**
 * Resultado do envio de um comando. SENT significa apenas que o CSMS aceitou
 * despachar o comando ao carregador: nunca que a recarga começou ou terminou.
 */
export type CommandDispatch = { status: 'SENT' } | { status: 'NOT_SENT'; detail: string };

/** Transação como o CSMS a registrou. */
export interface CsmsTransaction {
  transactionId: string;
  connectorId: number | null;
  active: boolean;
  startedAt: Date | null;
  meterStartWh: number | null;
  endedAt: Date | null;
  meterStopWh: number | null;
  stopReason: string | null;
}

export interface CsmsSubscription {
  subscriptionId: number;
  created: boolean;
}

export interface CsmsPort {
  registerStation(input: RegisterStationInput): Promise<void>;
  /** Garante que o CSMS envia os eventos do carregador para o webhook do backend. */
  ensureEventSubscription(ocppIdentity: string, webhookUrl: string): Promise<CsmsSubscription>;
  /** Cria um idTag aceito, de uso único, para uma sessão. Idempotente. */
  createSingleUseIdTag(idTag: string): Promise<void>;
  /** Bloqueia o idTag, para que nenhuma nova transação use a mesma sessão. Idempotente. */
  blockIdTag(idTag: string): Promise<void>;
  requestStart(input: {
    ocppIdentity: string;
    connectorId: number;
    idTag: string;
  }): Promise<CommandDispatch>;
  requestStop(input: { ocppIdentity: string; transactionId: string }): Promise<CommandDispatch>;
  findTransactionByIdTag(ocppIdentity: string, idTag: string): Promise<CsmsTransaction | null>;
  getTransaction(ocppIdentity: string, transactionId: string): Promise<CsmsTransaction | null>;
}

/** O CSMS não respondeu ou respondeu com erro de servidor; o resultado é desconhecido. */
export class CsmsUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CsmsUnavailableError';
  }
}

/** O CSMS recusou a requisição (dados inválidos, carregador inexistente etc.). */
export class CsmsRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'CsmsRequestError';
  }
}
