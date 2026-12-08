import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { AUTH, type Auth } from '../auth/better-auth.js';
import { MERCHANT_ROLES, type RoleGrant } from '../auth/permissions.js';
import { DATABASE, type Database } from '../db/database.js';
import {
  authSessions,
  authTwoFactors,
  merchants,
  userRoles,
  users,
  type User,
} from '../db/schema.js';

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** Senha temporária forte (20 caracteres, ~115 bits). */
export function temporaryPassword(): string {
  let out = '';
  for (let i = 0; i < 20; i++) out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return out;
}

export interface UserView {
  id: string;
  name: string;
  email: string;
  status: string;
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  roles: RoleGrant[];
  createdAt: Date;
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * Cria um usuário de painel com senha temporária, que precisa ser trocada
   * no primeiro acesso. A senha é devolvida uma única vez e não é guardada.
   */
  async create(input: { name: string; email: string; roles: RoleGrant[] }): Promise<{
    user: UserView;
    temporaryPassword: string;
  }> {
    const email = input.email.trim().toLowerCase();
    await this.validateRoles(input.roles);
    const [existing] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    if (existing) throw new ConflictException('Já existe um usuário com este e-mail');

    const password = temporaryPassword();
    const ctx = await this.auth.$context;
    const hash = await ctx.password.hash(password);
    const created = await ctx.internalAdapter.createUser(
      {
        name: input.name.trim(),
        email,
        emailVerified: false,
        mustChangePassword: true,
        status: 'ACTIVE',
      },
      { method: 'admin' },
    );
    await ctx.internalAdapter.linkAccount({
      userId: created.id,
      providerId: 'credential',
      accountId: created.id,
      password: hash,
    });
    await this.db.transaction(async (tx) => {
      if (input.roles.length > 0) {
        await tx.insert(userRoles).values(
          input.roles.map((r) => ({
            userId: created.id,
            role: r.role,
            merchantId: r.merchantId,
          })),
        );
      }
      await this.audit.record(
        {
          actorType: 'user',
          action: 'user.criado',
          entityType: 'user',
          entityId: created.id,
          data: { email, roles: input.roles },
        },
        tx,
      );
    });
    return { user: await this.get(created.id), temporaryPassword: password };
  }

  async list(): Promise<UserView[]> {
    const rows = await this.db.select().from(users).orderBy(asc(users.name));
    return this.withRoles(rows);
  }

  async get(userId: string): Promise<UserView> {
    const [row] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!row) throw new NotFoundException('Usuário não encontrado');
    return (await this.withRoles([row]))[0]!;
  }

  /** Substitui os perfis do usuário. */
  async setRoles(actorId: string, userId: string, roles: RoleGrant[]): Promise<UserView> {
    const before = await this.get(userId);
    await this.validateRoles(roles);
    if (actorId === userId && !roles.some((r) => r.role === 'PLATFORM_ADMIN')) {
      throw new BadRequestException('Você não pode remover o próprio perfil de administrador');
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      if (roles.length > 0) {
        await tx
          .insert(userRoles)
          .values(roles.map((r) => ({ userId, role: r.role, merchantId: r.merchantId })));
      }
      if (before.roles.some((r) => r.role === 'PLATFORM_ADMIN'))
        await this.assertAnotherAdmin(tx, userId, roles);
      await this.audit.record(
        {
          actorType: 'user',
          action: 'user.perfis_alterados',
          entityType: 'user',
          entityId: userId,
          data: { antes: before.roles, depois: roles },
        },
        tx,
      );
    });
    await this.revokeSessions(userId);
    return this.get(userId);
  }

  async setStatus(
    actorId: string,
    userId: string,
    status: 'ACTIVE' | 'DISABLED',
  ): Promise<UserView> {
    const before = await this.get(userId);
    if (actorId === userId && status === 'DISABLED') {
      throw new BadRequestException('Você não pode desativar a própria conta');
    }
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ status, updatedAt: new Date() }).where(eq(users.id, userId));
      if (status === 'DISABLED' && before.roles.some((r) => r.role === 'PLATFORM_ADMIN')) {
        await this.assertAnotherAdmin(tx, userId, []);
      }
      await this.audit.record(
        {
          actorType: 'user',
          action: status === 'DISABLED' ? 'user.desativado' : 'user.reativado',
          entityType: 'user',
          entityId: userId,
          data: { antes: before.status, depois: status },
        },
        tx,
      );
    });
    if (status === 'DISABLED') await this.revokeSessions(userId);
    return this.get(userId);
  }

  /** Nova senha temporária; encerra as sessões abertas. */
  async resetPassword(userId: string): Promise<{ temporaryPassword: string }> {
    await this.get(userId);
    const password = temporaryPassword();
    const ctx = await this.auth.$context;
    await ctx.internalAdapter.updatePassword(userId, await ctx.password.hash(password));
    await this.db
      .update(users)
      .set({ mustChangePassword: true, updatedAt: new Date() })
      .where(eq(users.id, userId));
    await this.revokeSessions(userId);
    await this.audit.record({
      actorType: 'user',
      action: 'user.senha_redefinida',
      entityType: 'user',
      entityId: userId,
    });
    return { temporaryPassword: password };
  }

  /** Remove o MFA (aparelho perdido). O usuário cadastra de novo no próximo acesso. */
  async resetMfa(actorId: string, userId: string): Promise<UserView> {
    if (actorId === userId) {
      throw new BadRequestException(
        'Você não pode redefinir o próprio MFA; peça a outro administrador',
      );
    }
    await this.get(userId);
    await this.db.transaction(async (tx) => {
      await tx.delete(authTwoFactors).where(eq(authTwoFactors.userId, userId));
      await tx
        .update(users)
        .set({ twoFactorEnabled: false, updatedAt: new Date() })
        .where(eq(users.id, userId));
      await this.audit.record(
        { actorType: 'user', action: 'user.mfa_removido', entityType: 'user', entityId: userId },
        tx,
      );
    });
    await this.revokeSessions(userId);
    return this.get(userId);
  }

  async revokeSessions(userId: string): Promise<void> {
    await this.db.delete(authSessions).where(eq(authSessions.userId, userId));
  }

  private async assertAnotherAdmin(
    tx: Parameters<Parameters<Database['transaction']>[0]>[0],
    userId: string,
    newRoles: RoleGrant[],
  ): Promise<void> {
    if (newRoles.some((r) => r.role === 'PLATFORM_ADMIN')) return;
    const others = await tx
      .select({ id: users.id })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(
        and(eq(userRoles.role, 'PLATFORM_ADMIN'), ne(users.id, userId), eq(users.status, 'ACTIVE')),
      )
      .limit(1);
    if (others.length === 0) {
      throw new BadRequestException('A plataforma precisa de ao menos um administrador ativo');
    }
  }

  private async validateRoles(roles: RoleGrant[]): Promise<void> {
    const seen = new Set<string>();
    for (const r of roles) {
      const merchantRole = MERCHANT_ROLES.includes(r.role);
      if (merchantRole && !r.merchantId) {
        throw new BadRequestException(`O perfil ${r.role} exige um estabelecimento`);
      }
      if (!merchantRole && r.merchantId) {
        throw new BadRequestException(`O perfil ${r.role} não se liga a estabelecimento`);
      }
      const key = `${r.role}|${r.merchantId ?? ''}`;
      if (seen.has(key)) throw new BadRequestException('Perfil repetido');
      seen.add(key);
    }
    const ids = [...new Set(roles.map((r) => r.merchantId).filter((v): v is string => !!v))];
    if (ids.length > 0) {
      const found = await this.db
        .select({ id: merchants.id })
        .from(merchants)
        .where(inArray(merchants.id, ids));
      if (found.length !== ids.length)
        throw new BadRequestException('Estabelecimento não encontrado');
    }
  }

  private async withRoles(rows: User[]): Promise<UserView[]> {
    if (rows.length === 0) return [];
    const grants = await this.db
      .select()
      .from(userRoles)
      .where(
        inArray(
          userRoles.userId,
          rows.map((r) => r.id),
        ),
      );
    return rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      status: u.status,
      twoFactorEnabled: u.twoFactorEnabled,
      mustChangePassword: u.mustChangePassword,
      roles: grants
        .filter((g) => g.userId === u.id)
        .map((g) => ({ role: g.role, merchantId: g.merchantId })),
      createdAt: u.createdAt,
    }));
  }
}
