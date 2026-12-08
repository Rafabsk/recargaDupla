import { z } from 'zod';

/**
 * Ambientes reconhecidos. "test" é o ambiente de CI; "staging" é a
 * homologação. Simuladores e o modo TEST_NO_PAYMENT nunca valem em "production".
 */
export const APP_ENVS = ['development', 'test', 'staging', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const secret = (name: string) =>
  z
    .string({ error: `${name} é obrigatório` })
    .min(32, `${name} precisa ter pelo menos 32 caracteres`)
    .regex(/^[A-Za-z0-9_\-.~]+$/, `${name} só pode conter letras, números e - _ . ~`);

const envSchema = z
  .object({
    APP_ENV: z.enum(APP_ENVS, { error: `APP_ENV deve ser um de: ${APP_ENVS.join(', ')}` }),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(['error', 'warn', 'log', 'debug', 'verbose']).default('log'),

    DATABASE_URL: z.url({ error: 'DATABASE_URL deve ser uma URL postgres://' }),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

    CITRINEOS_API_URL: z.url(),
    CITRINEOS_GRAPHQL_URL: z.url(),
    CITRINEOS_TENANT_ID: z.coerce.number().int().positive().default(1),
    CITRINEOS_AUTH_MODE: z.enum(['localDev']).default('localDev'),
    HASURA_ADMIN_SECRET: z.string().min(1, 'HASURA_ADMIN_SECRET é obrigatório'),
    CSMS_HTTP_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),

    CSMS_WEBHOOK_BASE_URL: z.url({ error: 'CSMS_WEBHOOK_BASE_URL deve ser uma URL http(s)' }),
    CSMS_WEBHOOK_SECRET: secret('CSMS_WEBHOOK_SECRET'),

    /** Segredo do Better Auth (assina cookies e tokens). Mínimo de 32 caracteres. */
    BETTER_AUTH_SECRET: secret('BETTER_AUTH_SECRET'),
    /** URL pública desta API (base dos cookies e das rotas /api/auth). */
    PUBLIC_API_URL: z.url({ error: 'PUBLIC_API_URL deve ser uma URL http(s)' }),
    /** Origens dos painéis web autorizadas, separadas por vírgula. */
    PANEL_ORIGINS: z
      .string()
      .min(1, 'PANEL_ORIGINS é obrigatório')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.url({ error: 'PANEL_ORIGINS deve listar URLs http(s)' })).min(1)),
    /** Início da URL gravada nos QR Codes dos conectores (fluxo web do motorista). */
    PUBLIC_QR_BASE_URL: z.url({ error: 'PUBLIC_QR_BASE_URL deve ser uma URL http(s)' }),
    PANEL_SESSION_HOURS: z.coerce.number().int().min(1).max(24).default(8),
    /** Saltos de proxy confiáveis para obter o IP do cliente (0 = conexão direta). */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(300),

    TEST_NO_PAYMENT_ENABLED: booleanFromString.default(false),
    SESSION_START_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(600).default(120),
    SESSION_STOP_RETRY_SECONDS: z.coerce.number().int().min(5).max(600).default(60),
    RECONCILIATION_INTERVAL_SECONDS: z.coerce.number().int().min(1).max(3600).default(30),
    SUBSCRIPTION_CHECK_INTERVAL_SECONDS: z.coerce.number().int().min(10).max(86_400).default(300),
    /** Carregador conectado sem mensagens por este tempo é marcado sem comunicação. */
    STATION_STALE_SECONDS: z.coerce.number().int().min(30).max(86_400).default(180),
    INBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(1000).default(20),
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV !== 'production') return;
    if (env.TEST_NO_PAYMENT_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['TEST_NO_PAYMENT_ENABLED'],
        message: 'TEST_NO_PAYMENT_ENABLED não pode ser ativado em produção',
      });
    }
    for (const origin of [env.PUBLIC_API_URL, env.PUBLIC_QR_BASE_URL, ...env.PANEL_ORIGINS]) {
      if (!origin.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['PUBLIC_API_URL'],
          message: `em produção todas as URLs públicas devem usar https (${origin})`,
        });
      }
    }
    if (env.CITRINEOS_AUTH_MODE === 'localDev') {
      ctx.addIssue({
        code: 'custom',
        path: ['CITRINEOS_AUTH_MODE'],
        message:
          'CITRINEOS_AUTH_MODE=localDev só é permitido fora de produção; a autenticação de produção do CitrineOS ainda não foi configurada',
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Configuração inválida:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Valida as variáveis de ambiente. Falha na inicialização se algo estiver errado. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(raiz)'}: ${issue.message}`),
    );
  }
  return Object.freeze(result.data);
}

export const APP_CONFIG = Symbol('APP_CONFIG');
