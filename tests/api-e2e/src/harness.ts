// Infraestrutura dos testes de ponta a ponta do backend: sobe a API compilada
// como processo filho, entra como administrador (senha + TOTP) e fala com ela
// pelas rotas autenticadas do painel; também consulta os bancos.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { secretFromUri, totp } from './totp.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const apiDist = `${repoRoot}apps/api/dist`;

export const env = {
  port: Number(process.env.E2E_API_PORT ?? '3100'),
  databaseUrl: required('DATABASE_URL'),
  panelOrigin: process.env.E2E_PANEL_ORIGIN ?? 'http://localhost:5173',
  // Segredo descartável por execução quando o ambiente não define um.
  authSecret: process.env.BETTER_AUTH_SECRET ?? randomBytes(32).toString('hex'),
  webhookSecret: required('CSMS_WEBHOOK_SECRET'),
  chargerPassword: required('CHARGER_PASSWORD'),
  wsUrl: process.env.CSMS_WS_URL ?? 'ws://localhost:8082',
  graphqlUrl: process.env.CITRINEOS_GRAPHQL_URL ?? 'http://localhost:8090/v1/graphql',
  hasuraSecret: process.env.HASURA_ADMIN_SECRET ?? 'dev-hasura-admin-secret',
  webhookHost: process.env.WEBHOOK_HOST ?? 'host.docker.internal',
};

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} não definido (veja .env.example)`);
  return v;
}

/** Saída da API durante os testes (o CI mostra este arquivo quando falha). */
export const apiLogFile = process.env.E2E_API_LOG ?? `${tmpdir()}/recargadupla-api-e2e.log`;

export const apiUrl = `http://127.0.0.1:${env.port}`;

/** Variáveis da API nos testes: prazos curtos para exercitar a reconciliação. */
export function apiEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    APP_ENV: 'test',
    PORT: String(env.port),
    HOST: '0.0.0.0',
    LOG_LEVEL: 'warn',
    CSMS_WEBHOOK_BASE_URL: `http://${env.webhookHost}:${env.port}`,
    TEST_NO_PAYMENT_ENABLED: 'true',
    BETTER_AUTH_SECRET: env.authSecret,
    PUBLIC_API_URL: `http://127.0.0.1:${env.port}`,
    PANEL_ORIGINS: env.panelOrigin,
    PUBLIC_QR_BASE_URL: `${env.panelOrigin}/c`,
    // Os testes fazem muitas chamadas seguidas do mesmo IP.
    RATE_LIMIT_PER_MINUTE: '100000',
    SESSION_START_TIMEOUT_SECONDS: '6',
    SESSION_STOP_RETRY_SECONDS: '5',
    RECONCILIATION_INTERVAL_SECONDS: '1',
    SUBSCRIPTION_CHECK_INTERVAL_SECONDS: '10',
    ...overrides,
  };
}

export async function runMigrations(): Promise<void> {
  const code = await runToExit(['db/migrate.js'], apiEnv());
  if (code.exitCode !== 0) throw new Error(`migração falhou: ${code.output}`);
}

export function runToExit(
  args: string[],
  childEnv: NodeJS.ProcessEnv,
): Promise<{ exitCode: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      args.map((a, i) => (i === 0 ? `${apiDist}/${a}` : a)),
      { env: childEnv },
    );
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('exit', (exitCode) => resolve({ exitCode, output }));
  });
}

export class ApiProcess {
  private child: ChildProcess | undefined;
  output = '';

  constructor(private readonly overrides: Record<string, string> = {}) {}

  async start(): Promise<void> {
    this.output = '';
    this.child = spawn(process.execPath, [`${apiDist}/main.js`], { env: apiEnv(this.overrides) });
    const collect = (d: Buffer) => {
      this.output += d;
      appendFileSync(apiLogFile, d);
    };
    this.child.stdout!.on('data', collect);
    this.child.stderr!.on('data', collect);
    await waitFor(
      async () => {
        if (this.child?.exitCode !== null) throw new Error(`API saiu na partida:\n${this.output}`);
        try {
          return (await fetch(`${apiUrl}/health`)).ok || undefined;
        } catch {
          return undefined;
        }
      },
      { what: 'API responder /health', timeoutMs: 20_000 },
    );
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child || child.exitCode !== null) return;
    const exited = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Cliente HTTP com cookies, como o navegador do painel: guarda o cookie de
 * sessão (HttpOnly) e manda a origem do painel.
 */
export class Client {
  private readonly cookies = new Map<string, string>();
  email = '';
  password = '';
  totpSecret = '';
  userId = '';

  /** Espera e repete quando o limite de tentativas do login responde 429. */
  waitOn429 = true;

  async request<T = Record<string, unknown>>(
    method: Method,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: T; headers: Headers }> {
    for (let attempt = 0; ; attempt++) {
      // O corpo pode ser uma função: um código TOTP é recalculado a cada tentativa.
      const payload = typeof body === 'function' ? (body as () => unknown)() : body;
      const res = await this.once<T>(method, path, payload, headers);
      // Todos os testes saem de 127.0.0.1: o limite do login vale para todos juntos.
      if (res.status !== 429 || !this.waitOn429 || !path.startsWith('/api/auth/') || attempt >= 5) {
        return res;
      }
      const wait = Number(res.headers.get('x-retry-after') ?? '10');
      await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
    }
  }

  private async once<T>(
    method: Method,
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ): Promise<{ status: number; body: T; headers: Headers }> {
    const res = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        origin: env.panelOrigin,
        ...(this.cookies.size > 0 ? { cookie: this.cookieHeader() } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const eq = pair!.indexOf('=');
      const name = pair!.slice(0, eq);
      const value = pair!.slice(eq + 1);
      if (value === '' || /max-age=0/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let parsed: unknown = undefined;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed as T, headers: res.headers };
  }

  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  clearCookies(): void {
    this.cookies.clear();
  }

  /** Login com senha e, se o MFA estiver ativo, código TOTP. */
  async signIn(email = this.email, password = this.password): Promise<number> {
    this.clearCookies();
    const res = await this.request<{ twoFactorRedirect?: boolean }>(
      'POST',
      '/api/auth/sign-in/email',
      { email, password },
    );
    if (res.status !== 200) return res.status;
    if (res.body.twoFactorRedirect) {
      const v = await this.request('POST', '/api/auth/two-factor/verify-totp', () => ({
        code: totp(this.totpSecret),
      }));
      return v.status;
    }
    return res.status;
  }

  /** Primeiro acesso: troca a senha temporária e ativa o TOTP. */
  async completeFirstAccess(temporaryPassword: string): Promise<void> {
    const newPassword = `E2e-${randomBytes(12).toString('base64url')}`;
    expect200(
      await this.request('POST', '/me/password', {
        currentPassword: temporaryPassword,
        newPassword,
      }),
      'troca de senha',
    );
    this.password = newPassword;
    const enable = await this.request<{ totpURI: string }>('POST', '/api/auth/two-factor/enable', {
      password: newPassword,
    });
    expect200(enable, 'ativação do MFA');
    this.totpSecret = secretFromUri(enable.body.totpURI);
    expect200(
      await this.request('POST', '/api/auth/two-factor/verify-totp', () => ({
        code: totp(this.totpSecret),
      })),
      'verificação do TOTP',
    );
  }
}

function expect200(res: { status: number; body: unknown }, what: string): void {
  if (res.status !== 200) throw new Error(`${what}: ${res.status} ${JSON.stringify(res.body)}`);
}

/** Administrador da plataforma usado pelos cenários (criado pela linha de comando). */
export const admin = new Client();

export async function bootstrapAdmin(): Promise<Client> {
  const email = `admin-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}@e2e.recargadupla.dev`;
  const result = await runToExit(
    ['cli/create-admin.js', '--email', email, '--name', 'Administrador E2E'],
    apiEnv(),
  );
  const temp = /Senha temporária \(mostrada só agora\): (\S+)/.exec(result.output)?.[1];
  if (result.exitCode !== 0 || !temp) throw new Error(`create-admin falhou: ${result.output}`);
  admin.email = email;
  const status = await admin.signIn(email, temp);
  if (status !== 200) throw new Error(`login do admin: ${status}`);
  await admin.completeFirstAccess(temp);
  const me = await admin.request<{ id: string; pendingSetup: string | null }>('GET', '/me');
  if (me.body.pendingSetup !== null) throw new Error(`admin pendente: ${me.body.pendingSetup}`);
  admin.userId = me.body.id;
  return admin;
}

/** Cria um usuário de painel pelo admin e conclui o primeiro acesso dele. */
export async function createPanelUser(
  roles: { role: string; merchantId?: string | null }[],
): Promise<Client> {
  const email = `u-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}@e2e.recargadupla.dev`;
  const res = await admin.request<{ user: { id: string }; temporaryPassword: string }>(
    'POST',
    '/admin/users',
    { name: 'Usuário E2E', email, roles: roles.map((r) => ({ merchantId: null, ...r })) },
  );
  if (res.status !== 201)
    throw new Error(`criar usuário: ${res.status} ${JSON.stringify(res.body)}`);
  const client = new Client();
  client.email = email;
  client.userId = res.body.user.id;
  if ((await client.signIn(email, res.body.temporaryPassword)) !== 200) throw new Error('login');
  await client.completeFirstAccess(res.body.temporaryPassword);
  return client;
}

/** Chamada como administrador. */
export async function api<T = Record<string, unknown>>(
  method: Method,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: T }> {
  return admin.request<T>(method, path, body, headers);
}

/** CNPJ válido (dígitos verificadores corretos) e único por execução. */
export function randomCnpj(): string {
  const base = Array.from({ length: 12 }, () => randomInt(10));
  const dv = (digits: number[]) => {
    const weights =
      digits.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const rest = weights.reduce((acc, w, i) => acc + w * digits[i]!, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  base.push(dv(base));
  base.push(dv(base));
  return base.join('');
}

/** Estabelecimento com uma unidade, para os cenários (dados só do banco de teste). */
export async function createMerchantWithSite(
  name: string,
): Promise<{ merchantId: string; siteId: string }> {
  const m = await api<{ id: string }>('POST', '/admin/merchants', {
    legalName: `${name} Ltda (E2E)`,
    tradeName: name,
    cnpj: randomCnpj(),
  });
  if (m.status !== 201) throw new Error(`estabelecimento: ${m.status} ${JSON.stringify(m.body)}`);
  const s = await api<{ id: string }>('POST', `/admin/merchants/${m.body.id}/sites`, {
    name: 'Unidade E2E',
    street: 'Rua de Teste',
    number: '1',
    district: 'Centro',
    city: 'São Paulo',
    state: 'SP',
    postalCode: '01001-000',
  });
  if (s.status !== 201) throw new Error(`unidade: ${s.status} ${JSON.stringify(s.body)}`);
  return { merchantId: m.body.id, siteId: s.body.id };
}

export interface SessionView {
  id: string;
  state: string;
  idTag: string;
  csmsTransactionId: string | null;
  startFailureReason: string | null;
  meterStartWh: number | null;
  meterStopWh: number | null;
  energyWh: number | null;
  stopReason: string | null;
  lateStart: boolean;
  endedAt: string | null;
  idTagBlockedAt: string | null;
  meterReadingCount: number;
  transitions: { from: string | null; to: string; reason: string | null; source: string }[];
}

export interface StationView {
  id: string;
  ocppIdentity: string;
  online: boolean;
  connectivity: string;
  vendor: string | null;
  protocol: string;
  merchant: { id: string } | null;
  connectors: {
    connectorId: number;
    status: string | null;
    qrCode: string | null;
    qrUrl: string | null;
    activeSession: { id: string; state: string; energyWh: number | null } | null;
  }[];
}

export async function getSession(id: string): Promise<SessionView> {
  const res = await api<SessionView>('GET', `/admin/sessions/${id}`);
  if (res.status !== 200) throw new Error(`GET sessão ${id}: ${res.status}`);
  return res.body;
}

export async function waitForState(
  id: string,
  state: string,
  timeoutMs = 30_000,
): Promise<SessionView> {
  let last: SessionView | undefined;
  try {
    return await waitFor(
      async () => {
        last = await getSession(id);
        return last.state === state ? last : undefined;
      },
      { what: `sessão em ${state}`, timeoutMs },
    );
  } catch (err) {
    throw new Error(
      `${(err as Error).message}; último estado ${last?.state} ${JSON.stringify(last?.transitions)}`,
    );
  }
}

let keySeq = 0;
export function idempotencyKey(): string {
  return `e2e-${Date.now().toString(36)}-${(keySeq++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Identificador OCPP -> id do carregador no backend. */
const stationIds = new Map<string, string>();

export function stationIdOf(ocppIdentity: string): string {
  const id = stationIds.get(ocppIdentity);
  if (!id) throw new Error(`${ocppIdentity} não foi cadastrado neste teste`);
  return id;
}

export async function getStation(ocppIdentity: string, client: Client = admin) {
  return client.request<StationView>('GET', `/admin/stations/${stationIdOf(ocppIdentity)}`);
}

export async function createSession(ocppIdentity: string, key = idempotencyKey()) {
  return api<SessionView>(
    'POST',
    '/admin/sessions/test',
    { stationId: stationIdOf(ocppIdentity), connectorId: 1 },
    { 'idempotency-key': key },
  );
}

let defaultSite: Promise<{ merchantId: string; siteId: string }> | undefined;

export async function registerStation(ocppIdentity: string, siteId?: string) {
  defaultSite ??= createMerchantWithSite('Posto E2E');
  const res = await api<{ station: StationView }>('POST', '/admin/stations', {
    ocppIdentity,
    siteId: siteId ?? (await defaultSite).siteId,
    connectors: [{ connectorId: 1, connectorType: 'TYPE_2', maxPowerW: 7400 }],
    password: env.chargerPassword,
  });
  if (res.status !== 201)
    throw new Error(`cadastro de ${ocppIdentity}: ${res.status} ${JSON.stringify(res.body)}`);
  stationIds.set(ocppIdentity, res.body.station.id);
  return res.body.station;
}

let pool: pg.Pool | undefined;
export function db(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: env.databaseUrl, max: 2 });
  return pool;
}
export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

export async function citrineGraphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(env.graphqlUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': env.hasuraSecret },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json()) as { data?: T; errors?: unknown };
  if (body.errors) throw new Error(JSON.stringify(body.errors));
  return body.data as T;
}

export async function waitFor<T>(
  check: () => T | undefined | false | Promise<T | undefined | false>,
  { timeoutMs = 20_000, intervalMs = 200, what = 'condição' } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`Tempo esgotado esperando ${what}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

export function uniqueStationId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1296)
    .toString(36)
    .toUpperCase()}`;
}
