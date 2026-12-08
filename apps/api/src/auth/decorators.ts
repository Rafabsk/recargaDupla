import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Permission, Principal } from './permissions.js';

export const PUBLIC_KEY = 'rd:public';
export const PERMISSION_KEY = 'rd:permission';
export const ALLOW_PENDING_SETUP_KEY = 'rd:allow-pending-setup';

/** Rota sem login (webhook do CSMS, saúde, consulta pública do QR). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/** Exige a permissão em ao menos um escopo; o escopo exato é conferido no serviço. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(PERMISSION_KEY, permission);

/** Liberada mesmo antes da troca de senha inicial e do cadastro do MFA. */
export const AllowPendingSetup = () => SetMetadata(ALLOW_PENDING_SETUP_KEY, true);

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Principal => {
    const req = ctx.switchToHttp().getRequest<{ principal?: Principal }>();
    if (!req.principal) throw new Error('Rota sem principal: falta o AuthGuard');
    return req.principal;
  },
);
