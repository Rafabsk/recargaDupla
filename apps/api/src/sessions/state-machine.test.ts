import { describe, expect, it } from 'vitest';
import { SESSION_STATES } from '../db/schema.js';
import {
  assertTransition,
  canTransition,
  InvalidTransitionError,
  isTerminal,
  TERMINAL_STATES,
} from './state-machine.js';

describe('máquina de estados da sessão', () => {
  it('só chega a CHARGING a partir de STARTING', () => {
    for (const from of SESSION_STATES) {
      expect(canTransition(from, 'CHARGING')).toBe(from === 'STARTING');
    }
  });

  it('não permite pular de AUTHORIZED direto para CHARGING ou COMPLETED', () => {
    expect(() => assertTransition('AUTHORIZED', 'CHARGING')).toThrow(InvalidTransitionError);
    expect(() => assertTransition('AUTHORIZED', 'COMPLETED')).toThrow(InvalidTransitionError);
  });

  it('percorre o caminho feliz', () => {
    const path = [
      'AUTHORIZED',
      'STARTING',
      'CHARGING',
      'STOPPING',
      'SETTLING',
      'COMPLETED',
    ] as const;
    for (let i = 1; i < path.length; i++) expect(canTransition(path[i - 1]!, path[i]!)).toBe(true);
  });

  it('aceita o fim pelo carregador sem pedido de parada', () => {
    expect(canTransition('CHARGING', 'SETTLING')).toBe(true);
  });

  it('estados terminais não têm saída', () => {
    for (const terminal of TERMINAL_STATES) {
      expect(isTerminal(terminal)).toBe(true);
      for (const to of SESSION_STATES) expect(canTransition(terminal, to)).toBe(false);
    }
  });

  it('pagamento pendente não inicia recarga', () => {
    expect(canTransition('AWAITING_PAYMENT', 'STARTING')).toBe(false);
    expect(canTransition('AWAITING_PAYMENT', 'AUTHORIZED')).toBe(true);
  });
});
