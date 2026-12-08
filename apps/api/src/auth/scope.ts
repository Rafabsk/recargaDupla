import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { inArray, sql, type SQL, type Column } from 'drizzle-orm';
import { can, scopeOf, type Permission, type Principal } from './permissions.js';

/**
 * Filtro SQL do escopo do usuário sobre uma coluna merchant_id. Plataforma
 * vê tudo; estabelecimento vê só os próprios.
 */
export function merchantFilter(
  principal: Principal,
  permission: Permission,
  column: Column,
): SQL | undefined {
  const scope = scopeOf(principal, permission);
  if (scope.all) return undefined;
  if (scope.merchantIds.length === 0) return sql`false`;
  return inArray(column, scope.merchantIds);
}

/**
 * Confere o acesso a um recurso de um estabelecimento. Responde 404 (não 403)
 * a quem não tem nenhum acesso, para não revelar que o recurso existe.
 */
export function assertCan(
  principal: Principal,
  permission: Permission,
  merchantId: string | null,
  readPermission: Permission = permission,
): void {
  if (can(principal, permission, merchantId)) return;
  if (!can(principal, readPermission, merchantId)) throw new NotFoundException('Não encontrado');
  throw new ForbiddenException('Seu perfil não tem acesso a esta função');
}
