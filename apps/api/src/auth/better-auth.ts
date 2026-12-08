// Configuração do Better Auth (identidade: e-mail e senha, sessões e TOTP).
// Perfis e escopo por estabelecimento ficam no backend (permissions.ts).
// Ver docs/adr/0007.
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config/env.js';
import type { Database } from '../db/database.js';
import {
  authAccounts,
  authRateLimits,
  authSessions,
  authTwoFactors,
  authVerifications,
  users,
} from '../db/schema.js';

/** Cabeçalho que o backend preenche com o IP real antes de chamar o Better Auth. */
export const CLIENT_IP_HEADER = 'x-rd-client-ip';
export const AUTH_BASE_PATH = '/api/auth';

export function createAuth(config: AppConfig, db: Database) {
  const production = config.APP_ENV === 'production';
  return betterAuth({
    appName: 'recargaDupla',
    baseURL: config.PUBLIC_API_URL,
    basePath: AUTH_BASE_PATH,
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: config.PANEL_ORIGINS,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
        twoFactor: authTwoFactors,
        rateLimit: authRateLimits,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // Contas de painel são criadas por um administrador; o cadastro do
      // motorista pelo app chega na etapa 3.
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
    },
    user: {
      additionalFields: {
        status: { type: 'string', input: false, required: false, defaultValue: 'ACTIVE' },
        mustChangePassword: { type: 'boolean', input: false, required: false, defaultValue: false },
      },
    },
    session: {
      expiresIn: config.PANEL_SESSION_HOURS * 3600,
      // Renovação deslizante: a sessão expira após inatividade.
      updateAge: 15 * 60,
      freshAge: 10 * 60,
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
        '/two-factor/verify-totp': { window: 60, max: 10 },
        '/two-factor/verify-backup-code': { window: 60, max: 5 },
        '/change-password': { window: 60, max: 5 },
      },
    },
    advanced: {
      database: { generateId: 'uuid' },
      cookiePrefix: 'rd',
      useSecureCookies: production,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure: production },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    databaseHooks: {
      session: {
        create: {
          // Usuário desativado não entra, mesmo com a senha certa.
          before: async (session) => {
            const [user] = await db
              .select({ status: users.status })
              .from(users)
              .where(eq(users.id, session.userId));
            return user?.status === 'ACTIVE';
          },
        },
      },
    },
    plugins: [
      twoFactor({
        issuer: production ? 'recargaDupla' : `recargaDupla (${config.APP_ENV})`,
        backupCodeOptions: { amount: 10, length: 10 },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export const AUTH = Symbol('AUTH');
