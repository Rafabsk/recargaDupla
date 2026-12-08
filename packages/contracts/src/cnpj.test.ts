import { describe, expect, it } from 'vitest';
import { formatCnpj, isValidCnpj, normalizeCnpj } from './cnpj.js';

describe('CNPJ', () => {
  it('aceita CNPJs com dígitos verificadores corretos, com ou sem pontuação', () => {
    // CNPJs públicos de órgãos (Receita Federal e Banco do Brasil).
    expect(isValidCnpj('00.394.460/0058-87')).toBe(true);
    expect(isValidCnpj('00000000000191')).toBe(true);
  });

  it('recusa dígitos errados, tamanhos errados e sequências repetidas', () => {
    expect(isValidCnpj('00.394.460/0058-88')).toBe(false);
    expect(isValidCnpj('1234567800019')).toBe(false);
    expect(isValidCnpj('11111111111111')).toBe(false);
    expect(isValidCnpj('abc')).toBe(false);
  });

  it('normaliza e formata', () => {
    expect(normalizeCnpj('00.394.460/0058-87')).toBe('00394460005887');
    expect(formatCnpj('00394460005887')).toBe('00.394.460/0058-87');
  });
});
