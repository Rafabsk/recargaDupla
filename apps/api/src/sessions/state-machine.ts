import type { SessionState } from '../db/schema.js';

/**
 * Transições permitidas da sessão de recarga. Qualquer outra é erro de
 * programação ou evento fora de ordem e é recusada.
 *
 * AWAITING_PAYMENT -> AUTHORIZED: pagamento confirmado pelo gateway (etapa 3)
 * AUTHORIZED: a sessão pode começar (Pix pago ou TEST_NO_PAYMENT fora de produção)
 * STARTING: comando enviado ao CSMS, aguardando confirmação do carregador
 * CHARGING: o carregador confirmou o StartTransaction
 * STOPPING: parada pedida, aguardando o StopTransaction
 * SETTLING: o carregador confirmou o fim; falta o acerto financeiro
 */
const TRANSITIONS: Record<SessionState, readonly SessionState[]> = {
  AWAITING_PAYMENT: ['AUTHORIZED', 'PAYMENT_EXPIRED', 'CANCELLED'],
  AUTHORIZED: ['STARTING', 'CANCELLED'],
  STARTING: ['CHARGING', 'START_FAILED'],
  CHARGING: ['STOPPING', 'SETTLING'],
  STOPPING: ['SETTLING'],
  SETTLING: ['COMPLETED', 'DISPUTED'],
  COMPLETED: [],
  START_FAILED: [],
  CANCELLED: [],
  PAYMENT_EXPIRED: [],
  DISPUTED: [],
};

export const TERMINAL_STATES: readonly SessionState[] = [
  'COMPLETED',
  'START_FAILED',
  'CANCELLED',
  'PAYMENT_EXPIRED',
  'DISPUTED',
];

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: SessionState,
    readonly to: SessionState,
  ) {
    super(`Transição de sessão inválida: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(from: SessionState, to: SessionState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: SessionState, to: SessionState): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

export function isTerminal(state: SessionState): boolean {
  return TERMINAL_STATES.includes(state);
}
