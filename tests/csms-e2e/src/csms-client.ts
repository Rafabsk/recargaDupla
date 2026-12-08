// Acesso às interfaces públicas do CitrineOS usado pelos testes de ponta a
// ponta. Esta é uma versão mínima, só para testes; a camada de integração de
// produção (CsmsPort / CitrineOsAdapter) vive no backend, a partir da etapa 1.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export const config = {
  apiUrl: process.env.CITRINEOS_API_URL ?? 'http://localhost:8080',
  graphqlUrl: process.env.CITRINEOS_GRAPHQL_URL ?? 'http://localhost:8090/v1/graphql',
  hasuraSecret: process.env.HASURA_ADMIN_SECRET ?? 'dev-hasura-admin-secret',
  wsUrl: process.env.CSMS_WS_URL ?? 'ws://localhost:8082',
  tenantId: Number(process.env.CITRINEOS_TENANT_ID ?? '1'),
  chargerId: process.env.CHARGER_ID ?? 'CHARGER-001',
  chargerPassword: process.env.CHARGER_PASSWORD ?? '',
  /** Host pelo qual o contêiner do CitrineOS alcança o webhook dos testes. */
  webhookHost: process.env.WEBHOOK_HOST ?? 'host.docker.internal',
};

let cachedToken: string | undefined;

export async function devToken(): Promise<string> {
  if (cachedToken) return cachedToken;
  const res = await fetch(`${config.apiUrl}/dev/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ roles: ['admin'], tenantId: config.tenantId }),
  });
  if (!res.ok) throw new Error(`dev/token respondeu ${res.status}`);
  cachedToken = ((await res.json()) as { accessToken: string }).accessToken;
  return cachedToken;
}

export async function citrineRest<T = unknown>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  query: Record<string, string | number> = {},
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const url = new URL(path, config.apiUrl);
  url.searchParams.set('tenantId', String(config.tenantId));
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${await devToken()}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
}

export async function graphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(config.graphqlUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': config.hasuraSecret },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json()) as { data?: T; errors?: unknown };
  if (!res.ok || body.errors) throw new Error(`GraphQL falhou: ${JSON.stringify(body.errors)}`);
  return body.data as T;
}

/**
 * Cria um idTag aceito no CitrineOS. O backend fará o mesmo por sessão paga:
 * um idTag de uso único, ligado à sessão, em vez de cartões RFID.
 */
export async function createIdTag(idToken: string): Promise<void> {
  const now = new Date().toISOString();
  await graphql(
    `
      mutation ($object: Authorizations_insert_input!) {
        insert_Authorizations_one(object: $object) {
          id
        }
      }
    `,
    {
      object: {
        idToken,
        idTokenType: 'Central',
        status: 'Accepted',
        tenantId: config.tenantId,
        createdAt: now,
        updatedAt: now,
      },
    },
  );
}

export interface WebhookEvent {
  ocppConnectionName: string;
  event: 'connected' | 'closed' | 'message';
  origin?: string;
  message?: string;
  info?: Record<string, string>;
  receivedAt: number;
}

/** Mensagem OCPP-J decodificada: [tipo, id, ação?, payload]. */
export function parseFrame(event: WebhookEvent): {
  type: number;
  id: string;
  action?: string;
  payload: Record<string, unknown>;
} | null {
  if (!event.message) return null;
  const frame = JSON.parse(event.message) as unknown[];
  const type = frame[0] as number;
  if (type === 2) {
    return {
      type,
      id: frame[1] as string,
      action: frame[2] as string,
      payload: frame[3] as Record<string, unknown>,
    };
  }
  return { type, id: frame[1] as string, payload: (frame[2] ?? {}) as Record<string, unknown> };
}

/**
 * Receptor de webhooks do OCPPRouter do CitrineOS. Sobe um servidor HTTP
 * local e registra uma assinatura para o carregador.
 */
export class WebhookReceiver {
  readonly events: WebhookEvent[] = [];
  private server: Server | undefined;
  private subscriptionId: number | undefined;
  private readonly secret = `t${Math.random().toString(36).slice(2)}`;

  async start(chargerId: string): Promise<void> {
    this.server = createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== `/csms-events/${this.secret}`) {
        res.writeHead(404).end();
        return;
      }
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        this.events.push({ ...(JSON.parse(raw) as WebhookEvent), receivedAt: Date.now() });
        res.writeHead(200).end();
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '0.0.0.0', resolve));
    const { port } = this.server.address() as AddressInfo;
    const url = `http://${config.webhookHost}:${port}/csms-events/${this.secret}`;
    const created = await citrineRest<number>(
      'POST',
      '/ocpprouter/subscription',
      {},
      {
        ocppConnectionName: chargerId,
        url,
        onConnect: true,
        onClose: true,
        onMessage: true,
        sentMessage: true,
      },
    );
    if (created.status !== 200) {
      throw new Error(
        `Falha ao criar assinatura: ${created.status} ${JSON.stringify(created.body)}`,
      );
    }
    this.subscriptionId = created.body;
  }

  async stop(): Promise<void> {
    if (this.subscriptionId !== undefined) {
      await citrineRest('DELETE', '/ocpprouter/subscription', { id: this.subscriptionId });
    }
    await new Promise<void>((resolve) => this.server?.close(() => resolve()) ?? resolve());
  }

  /** Ações OCPP recebidas do carregador (CALLs de origem ChargingStation). */
  inboundActions(): { action: string; payload: Record<string, unknown> }[] {
    return this.events
      .filter((e) => e.event === 'message' && e.origin === 'cs')
      .map(parseFrame)
      .filter((f): f is NonNullable<typeof f> => !!f && f.type === 2 && !!f.action)
      .map((f) => ({ action: f.action!, payload: f.payload }));
  }
}

export async function waitFor<T>(
  check: () => T | undefined | Promise<T | undefined>,
  { timeoutMs = 20_000, intervalMs = 250, what = 'condição' } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`Tempo esgotado esperando ${what}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
