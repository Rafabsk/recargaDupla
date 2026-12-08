import { describe, expect, it } from 'vitest';
import {
  createUserSchema,
  idempotencyKeySchema,
  merchantSchema,
  ocppIdentitySchema,
  passwordSchema,
  registerStationSchema,
  siteSchema,
  totpCodeSchema,
} from './schemas.js';

const station = {
  ocppIdentity: 'CHARGER-001',
  siteId: '0b8f0c39-5a51-4c6e-9b8e-3a1f7c2d9e10',
  connectors: [{ connectorId: 1, connectorType: 'TYPE_2', maxPowerW: 7400 }],
};

describe('esquemas compartilhados entre painel e backend', () => {
  it('normaliza CNPJ e CEP e recusa dígitos verificadores errados', () => {
    const m = merchantSchema.parse({
      legalName: 'Posto Ltda',
      tradeName: 'Posto',
      cnpj: '11.222.333/0001-81',
    });
    expect(m.cnpj).toBe('11222333000181');
    expect(
      merchantSchema.safeParse({
        legalName: 'Posto',
        tradeName: 'Posto',
        cnpj: '11.111.111/1111-11',
      }).success,
    ).toBe(false);
    const site = siteSchema.parse({
      name: 'Centro',
      street: 'Praça da Sé',
      number: '1',
      district: 'Sé',
      city: 'São Paulo',
      state: 'SP',
      postalCode: '01001-000',
    });
    expect(site.postalCode).toBe('01001000');
    expect(siteSchema.safeParse({ ...site, state: 'XX' }).success).toBe(false);
  });

  it('valida o cadastro de carregador', () => {
    expect(registerStationSchema.safeParse(station).success).toBe(true);
    expect(ocppIdentitySchema.safeParse('com espaço').success).toBe(false);
    const dup = registerStationSchema.safeParse({
      ...station,
      connectors: [station.connectors[0], station.connectors[0]],
    });
    expect(dup.success).toBe(false);
    expect(
      registerStationSchema.safeParse({
        ...station,
        connectors: [{ connectorId: 1, connectorType: 'TYPE_2', maxPowerW: 500 }],
      }).success,
    ).toBe(false);
    expect(registerStationSchema.safeParse({ ...station, password: 'curta' }).success).toBe(false);
  });

  it('exige senha forte, código TOTP de 6 dígitos e chave de idempotência', () => {
    expect(passwordSchema.safeParse('curta').success).toBe(false);
    expect(passwordSchema.safeParse('uma-senha-bem-longa').success).toBe(true);
    expect(totpCodeSchema.safeParse('12345').success).toBe(false);
    expect(totpCodeSchema.parse(' 123456 ')).toBe('123456');
    expect(idempotencyKeySchema.safeParse(undefined).success).toBe(false);
    expect(idempotencyKeySchema.safeParse('painel-abc12345').success).toBe(true);
  });

  it('perfil sem estabelecimento recebe merchantId nulo', () => {
    const u = createUserSchema.parse({
      name: 'Ana',
      email: 'ana@exemplo.com.br',
      roles: [{ role: 'PLATFORM_SUPPORT' }],
    });
    expect(u.roles[0]).toEqual({ role: 'PLATFORM_SUPPORT', merchantId: null });
    expect(
      createUserSchema.safeParse({ name: 'Ana', email: 'ana@x.com', roles: [{ role: 'CHEFE' }] })
        .success,
    ).toBe(false);
  });
});
