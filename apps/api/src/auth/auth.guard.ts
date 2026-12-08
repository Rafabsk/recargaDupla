import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { IncomingHttpHeaders } from 'node:http';
import { ALLOW_PENDING_SETUP_KEY, PERMISSION_KEY, PUBLIC_KEY } from './decorators.js';
import {
  hasAnyScope,
  panelSetupPending,
  scopeOf,
  type Permission,
  type Principal,
} from './permissions.js';
import { PrincipalService } from './principal.service.js';
import { currentContext } from './request-context.js';

/**
 * Guard global: toda rota exige login, salvo as marcadas com @Public().
 * Perfis de painel só passam depois da troca de senha inicial e do MFA.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PrincipalService) private readonly principals: PrincipalService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = context
      .switchToHttp()
      .getRequest<{ headers: IncomingHttpHeaders; principal?: Principal }>();
    const principal = await this.principals.fromHeaders(req.headers);
    if (!principal) throw new UnauthorizedException('Faça login para continuar');
    req.principal = principal;
    const ctx = currentContext();
    if (ctx) ctx.principal = principal;

    const pending = panelSetupPending(principal);
    if (pending && !this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_SETUP_KEY, targets)) {
      throw new ForbiddenException({
        code: pending,
        message:
          pending === 'MFA_OBRIGATORIO'
            ? 'Ative a verificação em duas etapas para usar o painel'
            : 'Troque a senha inicial para usar o painel',
      });
    }

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      PERMISSION_KEY,
      targets,
    );
    if (permission && !hasAnyScope(scopeOf(principal, permission))) {
      throw new ForbiddenException('Seu perfil não tem acesso a esta função');
    }
    return true;
  }
}
