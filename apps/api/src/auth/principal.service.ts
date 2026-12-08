import { Inject, Injectable } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import { eq } from 'drizzle-orm';
import type { IncomingHttpHeaders } from 'node:http';
import { DATABASE, type Database } from '../db/database.js';
import { userRoles, users } from '../db/schema.js';
import { AUTH, type Auth } from './better-auth.js';
import type { Principal } from './permissions.js';

@Injectable()
export class PrincipalService {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  /** Resolve o usuário da sessão (cookie ou Authorization: Bearer). */
  async fromHeaders(headers: IncomingHttpHeaders): Promise<Principal | null> {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(headers) });
    if (!session) return null;
    return this.load(session.user.id);
  }

  async load(userId: string): Promise<Principal | null> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user || user.status !== 'ACTIVE') return null;
    const roles = await this.db
      .select({ role: userRoles.role, merchantId: userRoles.merchantId })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      roles,
      twoFactorEnabled: user.twoFactorEnabled,
      mustChangePassword: user.mustChangePassword,
    };
  }
}
