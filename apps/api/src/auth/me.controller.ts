import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { eq } from 'drizzle-orm';
import type { IncomingHttpHeaders } from 'node:http';
import { changePasswordSchema } from '@recargadupla/contracts';
import { AuditService } from '../audit/audit.service.js';
import { parseInput } from '../common/validation.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { DATABASE, type Database } from '../db/database.js';
import { users } from '../db/schema.js';
import { AUTH, type Auth } from './better-auth.js';
import { AllowPendingSetup, CurrentPrincipal } from './decorators.js';
import { panelSetupPending, permissionsOf, type Principal } from './permissions.js';

@Controller('me')
export class MeController {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  @AllowPendingSetup()
  me(@CurrentPrincipal() principal: Principal) {
    return {
      id: principal.userId,
      name: principal.name,
      email: principal.email,
      roles: principal.roles,
      twoFactorEnabled: principal.twoFactorEnabled,
      pendingSetup: panelSetupPending(principal),
      permissions: permissionsOf(principal),
      environment: {
        appEnv: this.config.APP_ENV,
        testNoPaymentEnabled:
          this.config.TEST_NO_PAYMENT_ENABLED && this.config.APP_ENV !== 'production',
      },
    };
  }

  /** Troca de senha (inclusive a temporária). Encerra as outras sessões. */
  @Post('password')
  @HttpCode(200)
  @AllowPendingSetup()
  async changePassword(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
    @Req() req: { headers: IncomingHttpHeaders },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const input = parseInput(changePasswordSchema, body);
    if (input.newPassword === input.currentPassword) {
      throw new BadRequestException('A nova senha precisa ser diferente da atual');
    }
    if (input.newPassword.toLowerCase().includes(principal.email.split('@')[0]!.toLowerCase())) {
      throw new BadRequestException('A senha não pode conter o seu e-mail');
    }
    let headers: Headers;
    try {
      // Encerra as outras sessões e devolve um cookie de sessão novo.
      ({ headers } = await this.auth.api.changePassword({
        headers: fromNodeHeaders(req.headers),
        body: {
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
          revokeOtherSessions: true,
        },
        returnHeaders: true,
      }));
    } catch {
      throw new BadRequestException('Senha atual incorreta');
    }
    const cookies = headers.getSetCookie();
    if (cookies.length > 0) reply.header('set-cookie', cookies);
    await this.db
      .update(users)
      .set({ mustChangePassword: false, updatedAt: new Date() })
      .where(eq(users.id, principal.userId));
    await this.audit.record({
      actorType: 'user',
      action: 'user.senha_trocada',
      entityType: 'user',
      entityId: principal.userId,
    });
    return { ok: true };
  }
}
