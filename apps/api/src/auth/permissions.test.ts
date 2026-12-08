import { describe, expect, it } from 'vitest';
import { can, panelSetupPending, PERMISSIONS, scopeOf, type Principal } from './permissions.js';

const M1 = '11111111-1111-1111-1111-111111111111';
const M2 = '22222222-2222-2222-2222-222222222222';

function principal(roles: Principal['roles'], extra: Partial<Principal> = {}): Principal {
  return {
    userId: 'u',
    email: 'u@exemplo.com.br',
    name: 'U',
    roles,
    twoFactorEnabled: true,
    mustChangePassword: false,
    ...extra,
  };
}

describe('RBAC', () => {
  it('administrador da plataforma pode tudo em qualquer estabelecimento', () => {
    const admin = principal([{ role: 'PLATFORM_ADMIN', merchantId: null }]);
    for (const p of PERMISSIONS) {
      expect(can(admin, p, M1)).toBe(true);
      expect(can(admin, p, null)).toBe(true);
    }
  });

  it('operador só vê o próprio estabelecimento e não cadastra carregadores', () => {
    const op = principal([{ role: 'MERCHANT_OPERATOR', merchantId: M1 }]);
    expect(can(op, 'stations:read', M1)).toBe(true);
    expect(can(op, 'stations:read', M2)).toBe(false);
    expect(can(op, 'sessions:stop', M1)).toBe(true);
    expect(can(op, 'stations:write', M1)).toBe(false);
    expect(can(op, 'sessions:test', M1)).toBe(false);
    expect(can(op, 'users:manage', null)).toBe(false);
    expect(scopeOf(op, 'monitoring:read')).toEqual({ all: false, merchantIds: [M1] });
  });

  it('gestor financeiro do estabelecimento não opera sessões', () => {
    const fin = principal([{ role: 'MERCHANT_FINANCE', merchantId: M1 }]);
    expect(can(fin, 'stations:read', M1)).toBe(true);
    expect(can(fin, 'sessions:stop', M1)).toBe(false);
    expect(can(fin, 'monitoring:read', M1)).toBe(false);
  });

  it('suporte consulta e encerra sessões, mas não cadastra', () => {
    const sup = principal([{ role: 'PLATFORM_SUPPORT', merchantId: null }]);
    expect(can(sup, 'sessions:stop', M2)).toBe(true);
    expect(can(sup, 'merchants:write', null)).toBe(false);
    expect(can(sup, 'stations:write', M2)).toBe(false);
  });

  it('motorista não tem permissão de painel', () => {
    const driver = principal([{ role: 'DRIVER', merchantId: null }], { twoFactorEnabled: false });
    for (const p of PERMISSIONS) expect(can(driver, p, M1)).toBe(false);
    expect(panelSetupPending(driver)).toBeNull();
  });

  it('perfis de painel exigem troca da senha inicial e MFA', () => {
    const roles: Principal['roles'] = [{ role: 'MERCHANT_OPERATOR', merchantId: M1 }];
    expect(panelSetupPending(principal(roles, { mustChangePassword: true }))).toBe(
      'TROCA_DE_SENHA_OBRIGATORIA',
    );
    expect(panelSetupPending(principal(roles, { twoFactorEnabled: false }))).toBe(
      'MFA_OBRIGATORIO',
    );
    expect(panelSetupPending(principal(roles))).toBeNull();
  });

  it('soma perfis de vários estabelecimentos', () => {
    const op = principal([
      { role: 'MERCHANT_OPERATOR', merchantId: M1 },
      { role: 'MERCHANT_OPERATOR', merchantId: M2 },
    ]);
    expect(scopeOf(op, 'sessions:read')).toEqual({ all: false, merchantIds: [M1, M2] });
  });
});
