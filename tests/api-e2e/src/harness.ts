// Infraestrutura dos testes de ponta a ponta do backend: sobe a API compilada
// como processo filho, fala com ela pela API interna e consulta os bancos.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const apiDist = `${repoRoot}apps/api/dist`;

export const env = {
  port: Number(process.env.E2E_API_PORT ?? '3100'),
  databaseUrl: required('DATABASE_URL'),
  internalToken: required('INTERNAL_API_TOKEN'),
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
      args.map((a) => `${apiDist}/${a}`),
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

export async function api<T = Record<string, unknown>>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: T }> {
  const res = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${env.internalToken}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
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

export async function getSession(id: string): Promise<SessionView> {
  const res = await api<SessionView>('GET', `/internal/sessions/${id}`);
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

export async function createSession(ocppIdentity: string, key = idempotencyKey()) {
  return api<SessionView>(
    'POST',
    '/internal/sessions',
    { mode: 'TEST_NO_PAYMENT', ocppIdentity, connectorId: 1 },
    { 'idempotency-key': key },
  );
}

export async function registerStation(ocppIdentity: string) {
  const res = await api('POST', '/internal/charging-stations', {
    ocppIdentity,
    connectorCount: 1,
    password: env.chargerPassword,
  });
  if (res.status !== 201)
    throw new Error(`cadastro de ${ocppIdentity}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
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
