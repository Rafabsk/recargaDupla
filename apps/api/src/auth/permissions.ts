// Matriz de permissões por perfil (RBAC). Perfis da plataforma valem para
// todos os estabelecimentos; perfis de estabelecimento só para o próprio.
// Ver docs/adr/0007 e a tabela de perfis do documento de arquitetura.
import {
  MERCHANT_ROLES,
  PANEL_ROLES,
  PERMISSIONS,
  PLATFORM_ROLES,
  type Permission,
  type Role,
} from '@recargadupla/contracts';

export { MERCHANT_ROLES, PANEL_ROLES, PERMISSIONS, PLATFORM_ROLES, type Permission };

const MATRIX: Record<Permission, readonly Role[]> = {
  'merchants:read': [
    'PLATFORM_ADMIN',
    'PLATFORM_SUPPORT',
    'PLATFORM_FINANCE',
    'MERCHANT_OPERATOR',
    'MERCHANT_FINANCE',
  ],
  'merchants:write': ['PLATFORM_ADMIN'],
  'users:manage': ['PLATFORM_ADMIN'],
  'stations:read': [
    'PLATFORM_ADMIN',
    'PLATFORM_SUPPORT',
    'PLATFORM_FINANCE',
    'MERCHANT_OPERATOR',
    'MERCHANT_FINANCE',
  ],
  'stations:write': ['PLATFORM_ADMIN'],
  'monitoring:read': ['PLATFORM_ADMIN', 'PLATFORM_SUPPORT', 'MERCHANT_OPERATOR'],
  'sessions:read': ['PLATFORM_ADMIN', 'PLATFORM_SUPPORT', 'MERCHANT_OPERATOR'],
  'sessions:stop': ['PLATFORM_ADMIN', 'PLATFORM_SUPPORT', 'MERCHANT_OPERATOR'],
  'sessions:test': ['PLATFORM_ADMIN'],
  'audit:read': ['PLATFORM_ADMIN'],
};

export interface RoleGrant {
  role: Role;
  merchantId: string | null;
}

export interface Principal {
  userId: string;
  email: string;
  name: string;
  roles: RoleGrant[];
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
}

/** Escopo de uma permissão: todos os estabelecimentos, alguns ou nenhum. */
export type Scope = { all: true } | { all: false; merchantIds: string[] };

export function scopeOf(principal: Principal, permission: Permission): Scope {
  const allowed = MATRIX[permission];
  const merchantIds = new Set<string>();
  for (const grant of principal.roles) {
    if (!allowed.includes(grant.role)) continue;
    if (PLATFORM_ROLES.includes(grant.role)) return { all: true };
    if (grant.merchantId) merchantIds.add(grant.merchantId);
  }
  return { all: false, merchantIds: [...merchantIds] };
}

export function hasAnyScope(scope: Scope): boolean {
  return scope.all || scope.merchantIds.length > 0;
}

/** Pode exercer a permissão sobre este estabelecimento? (null = recurso da plataforma) */
export function can(
  principal: Principal,
  permission: Permission,
  merchantId: string | null,
): boolean {
  const scope = scopeOf(principal, permission);
  if (scope.all) return true;
  return merchantId !== null && scope.merchantIds.includes(merchantId);
}

export function usesPanel(principal: Principal): boolean {
  return principal.roles.some((g) => PANEL_ROLES.includes(g.role));
}

/** Pendência de segurança que impede usar o painel; null se está tudo certo. */
export function panelSetupPending(
  principal: Principal,
): 'TROCA_DE_SENHA_OBRIGATORIA' | 'MFA_OBRIGATORIO' | null {
  if (!usesPanel(principal)) return null;
  if (principal.mustChangePassword) return 'TROCA_DE_SENHA_OBRIGATORIA';
  if (!principal.twoFactorEnabled) return 'MFA_OBRIGATORIO';
  return null;
}

export function permissionsOf(principal: Principal): Record<Permission, Scope> {
  return Object.fromEntries(PERMISSIONS.map((p) => [p, scopeOf(principal, p)])) as Record<
    Permission,
    Scope
  >;
}
