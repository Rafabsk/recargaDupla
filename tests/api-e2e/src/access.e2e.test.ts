// Ponta a ponta: login com senha e TOTP, primeiro acesso, perfis, isolamento
// entre estabelecimentos, WebSocket de monitoramento, QR Code público e
// detecção de carregador sem comunicação.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { SimulatedCharger } from '@recargadupla/charger-simulator';
import {
  admin,
  api,
  ApiProcess,
  apiUrl,
  bootstrapAdmin,
  Client,
  closeDb,
  createMerchantWithSite,
  createPanelUser,
  createSession,
  db,
  env,
  getStation,
  registerStation,
  runMigrations,
  stationIdOf,
  uniqueStationId,
  waitFor,
  waitForState,
} from './harness.ts';
import { totp } from './totp.ts';

const apiProcess = new ApiProcess();
const chargers: SimulatedCharger[] = [];

async function connectCharger(prefix: string, siteId: string) {
  const identity = uniqueStationId(prefix);
  await registerStation(identity, siteId);
  const charger = new SimulatedCharger({
    endpoint: env.wsUrl,
    identity,
    password: env.chargerPassword,
    meterIntervalMs: 300,
  });
  chargers.push(charger);
  await charger.start();
  await waitFor(
    async () => {
      const s = (await getStation(identity)).body;
      return s.online && s.connectors[0]?.status === 'Available';
    },
    { what: `${identity} online` },
  );
  return { identity, charger, stationId: stationIdOf(identity) };
}

interface LiveMsg {
  type: string;
  stationId?: string;
  merchantId?: string | null;
  sessionId?: string | null;
}

/** Abre o WebSocket do painel; resolve com o código HTTP se for recusado. */
function openLive(
  client: Client | null,
  origin = env.panelOrigin,
): Promise<{ socket: WebSocket; messages: LiveMsg[] } | { rejected: number }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${apiUrl.replace('http', 'ws')}/ws`, {
      headers: { origin, ...(client ? { cookie: client.cookieHeader() } : {}) },
    });
    const messages: LiveMsg[] = [];
    socket.on('message', (d) => messages.push(JSON.parse(String(d)) as LiveMsg));
    socket.once('open', () => resolve({ socket, messages }));
    socket.once('unexpected-response', (_req, res) => resolve({ rejected: res.statusCode ?? 0 }));
    socket.once('error', reject);
  });
}

beforeAll(async () => {
  await runMigrations();
  await apiProcess.start();
  await bootstrapAdmin();
});

afterAll(async () => {
  for (const c of chargers) await c.disconnect().catch(() => undefined);
  await apiProcess.stop();
  await closeDb();
});

describe('login e primeiro acesso', () => {
  it('senha temporária obriga a troca de senha e o MFA antes de qualquer rota do painel', async () => {
    const created = await api<{ user: { id: string }; temporaryPassword: string }>(
      'POST',
      '/admin/users',
      {
        name: 'Suporte E2E',
        email: `suporte-${Date.now()}@e2e.recargadupla.dev`,
        roles: [{ role: 'PLATFORM_SUPPORT' }],
      },
    );
    expect(created.status).toBe(201);
    const temp = created.body.temporaryPassword;
    expect(temp.length).toBeGreaterThanOrEqual(20);
    // A senha não fica em texto puro em lugar nenhum.
    const { rows } = await db().query(`select password from auth_accounts where user_id = $1`, [
      created.body.user.id,
    ]);
    expect(rows[0].password).not.toContain(temp);

    const user = new Client();
    const email = (await api<{ email: string }>('GET', `/admin/users/${created.body.user.id}`)).body
      .email;
    expect(await user.signIn(email, temp)).toBe(200);
    const me = await user.request<{ pendingSetup: string }>('GET', '/me');
    expect(me.body.pendingSetup).toBe('TROCA_DE_SENHA_OBRIGATORIA');
    const blocked = await user.request<{ code: string }>('GET', '/admin/stations');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('TROCA_DE_SENHA_OBRIGATORIA');

    const weak = await user.request('POST', '/me/password', {
      currentPassword: temp,
      newPassword: 'curta',
    });
    expect(weak.status).toBe(400);
    const newPassword = `Nova-Senha-${Date.now()}`;
    expect(
      (await user.request('POST', '/me/password', { currentPassword: temp, newPassword })).status,
    ).toBe(200);
    const mfaBlocked = await user.request<{ code: string }>('GET', '/admin/stations');
    expect(mfaBlocked.status).toBe(403);
    expect(mfaBlocked.body.code).toBe('MFA_OBRIGATORIO');

    const enable = await user.request<{ totpURI: string; backupCodes: string[] }>(
      'POST',
      '/api/auth/two-factor/enable',
      { password: newPassword },
    );
    expect(enable.status).toBe(200);
    expect(enable.body.backupCodes).toHaveLength(10);
    user.totpSecret = new URL(enable.body.totpURI).searchParams.get('secret')!;
    expect(
      (await user.request('POST', '/api/auth/two-factor/verify-totp', { code: '000000' })).status,
    ).not.toBe(200);
    expect(
      (
        await user.request('POST', '/api/auth/two-factor/verify-totp', {
          code: totp(user.totpSecret),
        })
      ).status,
    ).toBe(200);
    expect((await user.request('GET', '/admin/stations')).status).toBe(200);

    // Novo login: a senha sozinha não abre sessão.
    user.clearCookies();
    const step1 = await user.request<{ twoFactorRedirect?: boolean }>(
      'POST',
      '/api/auth/sign-in/email',
      { email, password: newPassword },
    );
    expect(step1.body.twoFactorRedirect).toBe(true);
    expect((await user.request('GET', '/me')).status).toBe(401);
    expect(
      (
        await user.request('POST', '/api/auth/two-factor/verify-totp', {
          code: totp(user.totpSecret),
        })
      ).status,
    ).toBe(200);
    expect((await user.request('GET', '/me')).status).toBe(200);

    // Auditoria: criação do usuário e troca de senha.
    const audit = await db().query(
      `select action, actor_id from audit_log where entity_id = $1 order by id`,
      [created.body.user.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['user.criado', 'user.senha_trocada']),
    );
  });

  it('desativar o acesso encerra as sessões; senha temporária nova exige outro primeiro acesso', async () => {
    const user = await createPanelUser([{ role: 'PLATFORM_SUPPORT' }]);
    expect((await user.request('GET', '/me')).status).toBe(200);
    expect(await user.signIn(user.email, 'senha-errada-123')).toBe(401);
    expect(await user.signIn()).toBe(200);

    expect(
      (await api('PUT', `/admin/users/${user.userId}/status`, { status: 'DISABLED' })).status,
    ).toBe(200);
    expect((await user.request('GET', '/me')).status).toBe(401);
    expect(await user.signIn()).not.toBe(200);
    expect(
      (await api('PUT', `/admin/users/${user.userId}/status`, { status: 'ACTIVE' })).status,
    ).toBe(200);
    expect(await user.signIn()).toBe(200);

    const reset = await api<{ temporaryPassword: string }>(
      'POST',
      `/admin/users/${user.userId}/reset-password`,
    );
    expect(reset.status).toBe(200);
    expect((await user.request('GET', '/me')).status).toBe(401);
    expect(await user.signIn(user.email, reset.body.temporaryPassword)).toBe(200);
    const me = await user.request<{ pendingSetup: string }>('GET', '/me');
    expect(me.body.pendingSetup).toBe('TROCA_DE_SENHA_OBRIGATORIA');
  });

  it('o administrador não tira o próprio perfil, não se desativa e não zera o próprio MFA', async () => {
    expect(
      (
        await api('PUT', `/admin/users/${admin.userId}/roles`, {
          roles: [{ role: 'PLATFORM_SUPPORT' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (await api('PUT', `/admin/users/${admin.userId}/status`, { status: 'DISABLED' })).status,
    ).toBe(400);
    expect((await api('POST', `/admin/users/${admin.userId}/reset-mfa`)).status).toBe(400);
    // Perfil de estabelecimento sem estabelecimento é recusado.
    const bad = await api('POST', '/admin/users', {
      name: 'Sem Estab',
      email: `sem-${Date.now()}@e2e.recargadupla.dev`,
      roles: [{ role: 'MERCHANT_OPERATOR' }],
    });
    expect(bad.status).toBe(400);
  });
});

describe('perfis e isolamento entre estabelecimentos', () => {
  let a: { merchantId: string; siteId: string };
  let b: { merchantId: string; siteId: string };
  let stationA: { identity: string; stationId: string };
  let stationB: { identity: string; stationId: string };
  let operatorA: Client;
  let financeA: Client;
  let support: Client;

  beforeAll(async () => {
    a = await createMerchantWithSite('Posto A E2E');
    b = await createMerchantWithSite('Posto B E2E');
    stationA = await connectCharger('E2E-RBAC-A', a.siteId);
    stationB = await connectCharger('E2E-RBAC-B', b.siteId);
    operatorA = await createPanelUser([{ role: 'MERCHANT_OPERATOR', merchantId: a.merchantId }]);
    financeA = await createPanelUser([{ role: 'MERCHANT_FINANCE', merchantId: a.merchantId }]);
    support = await createPanelUser([{ role: 'PLATFORM_SUPPORT' }]);
  }, 300_000); // o limite de tentativas de login pode fazer esperar

  it('operador vê só carregadores, sessões e cadastro do próprio estabelecimento', async () => {
    const list = await operatorA.request<{ id: string }[]>('GET', '/admin/stations');
    expect(list.status).toBe(200);
    const ids = list.body.map((s) => s.id);
    expect(ids).toContain(stationA.stationId);
    expect(ids).not.toContain(stationB.stationId);
    // Recurso de outro estabelecimento responde como inexistente.
    expect((await operatorA.request('GET', `/admin/stations/${stationB.stationId}`)).status).toBe(
      404,
    );
    expect((await operatorA.request('GET', `/admin/merchants/${b.merchantId}`)).status).toBe(404);
    const merchants = await operatorA.request<{ id: string }[]>('GET', '/admin/merchants');
    expect(merchants.body.map((m) => m.id)).toEqual([a.merchantId]);
    expect(
      (await operatorA.request('GET', `/admin/stations/${stationB.stationId}/connectors/1/qr.svg`))
        .status,
    ).toBe(404);
  });

  it('operador encerra recarga do próprio estabelecimento e não a de outro', async () => {
    const sa = await createSession(stationA.identity);
    const sb = await createSession(stationB.identity);
    expect(sa.status).toBe(201);
    expect(sb.status).toBe(201);
    await waitForState(sa.body.id, 'CHARGING');
    await waitForState(sb.body.id, 'CHARGING');

    const sessions = await operatorA.request<{ id: string }[]>('GET', '/admin/sessions');
    expect(sessions.body.map((s) => s.id)).toContain(sa.body.id);
    expect(sessions.body.map((s) => s.id)).not.toContain(sb.body.id);
    expect((await operatorA.request('GET', `/admin/sessions/${sb.body.id}`)).status).toBe(404);
    expect((await operatorA.request('POST', `/admin/sessions/${sb.body.id}/stop`)).status).toBe(
      404,
    );
    expect((await operatorA.request('POST', `/admin/sessions/${sa.body.id}/stop`)).status).toBe(
      202,
    );
    await waitForState(sa.body.id, 'COMPLETED');

    // O encerramento fica na auditoria com o usuário que pediu.
    const audit = await db().query(
      `select actor_type, actor_id, ip, request_id from audit_log
        where entity_id = $1 and action = 'csms.remote_stop_enviado'`,
      [sa.body.id],
    );
    expect(audit.rows[0]).toMatchObject({ actor_type: 'user', actor_id: operatorA.userId });
    expect(audit.rows[0].request_id).toBeTruthy();

    expect((await api('POST', `/admin/sessions/${sb.body.id}/stop`)).status).toBe(202);
    await waitForState(sb.body.id, 'COMPLETED');
  });

  it('financeiro do estabelecimento não monitora nem encerra recargas', async () => {
    expect((await financeA.request('GET', '/admin/sessions')).status).toBe(403);
    const stations = await financeA.request<{ id: string }[]>('GET', '/admin/stations');
    expect(stations.body.map((s) => s.id)).toEqual([stationA.stationId]);
    const live = await openLive(financeA);
    expect(live).toEqual({ rejected: 403 });
  });

  it('só o administrador cadastra carregadores, estabelecimentos, usuários e sessões de teste', async () => {
    const register = {
      ocppIdentity: uniqueStationId('E2E-NEGADO'),
      siteId: a.siteId,
      connectors: [{ connectorId: 1, connectorType: 'TYPE_2', maxPowerW: 7400 }],
    };
    for (const c of [support, operatorA, financeA]) {
      expect((await c.request('POST', '/admin/stations', register)).status).toBe(403);
      expect((await c.request('GET', '/admin/users')).status).toBe(403);
      expect(
        (
          await c.request(
            'POST',
            '/admin/sessions/test',
            { stationId: stationA.stationId, connectorId: 1 },
            { 'idempotency-key': `negado-${Date.now()}` },
          )
        ).status,
      ).toBe(403);
      expect(
        (await c.request('PATCH', `/admin/merchants/${a.merchantId}`, { status: 'SUSPENDED' }))
          .status,
      ).toBe(403);
    }
    // Suporte da plataforma lê todos os estabelecimentos.
    expect((await support.request('GET', `/admin/stations/${stationB.stationId}`)).status).toBe(
      200,
    );
  });

  it('WebSocket exige sessão e origem do painel e entrega só os eventos do escopo', async () => {
    expect(await openLive(null)).toEqual({ rejected: 401 });
    expect(await openLive(admin, 'https://site-malicioso.example')).toEqual({ rejected: 403 });

    const opLive = await openLive(operatorA);
    const adminLive = await openLive(admin);
    if ('rejected' in opLive || 'rejected' in adminLive) throw new Error('WebSocket recusado');
    await waitFor(() => opLive.messages.some((m) => m.type === 'hello'), { what: 'hello' });

    const sa = await createSession(stationA.identity);
    const sb = await createSession(stationB.identity);
    await waitForState(sa.body.id, 'CHARGING');
    await waitForState(sb.body.id, 'CHARGING');
    await waitFor(
      () =>
        adminLive.messages.some((m) => m.sessionId === sa.body.id) &&
        adminLive.messages.some((m) => m.sessionId === sb.body.id),
      { what: 'eventos das duas sessões no admin' },
    );
    expect(opLive.messages.some((m) => m.sessionId === sa.body.id)).toBe(true);
    expect(opLive.messages.filter((m) => m.stationId === stationB.stationId)).toEqual([]);
    expect(opLive.messages.filter((m) => m.merchantId && m.merchantId !== a.merchantId)).toEqual(
      [],
    );

    for (const s of [sa, sb]) {
      await api('POST', `/admin/sessions/${s.body.id}/stop`);
      await waitForState(s.body.id, 'COMPLETED');
    }
    opLive.socket.close();
    adminLive.socket.close();
  });

  it('QR Code público mostra o conector e some quando o estabelecimento é suspenso', async () => {
    const station = (await getStation(stationA.identity)).body;
    const code = station.connectors[0]!.qrCode!;
    expect(station.connectors[0]!.qrUrl).toBe(`${env.panelOrigin}/c/${code}`);
    const pub = await fetch(`${apiUrl}/public/connectors/${code}`);
    expect(pub.status).toBe(200);
    expect(await pub.json()).toMatchObject({
      code,
      connectorId: 1,
      connectorType: 'TYPE_2',
      maxPowerW: 7400,
      site: { merchant: 'Posto A E2E' },
    });
    expect((await fetch(`${apiUrl}/public/connectors/ZZZZZZZZZZ`)).status).toBe(404);
    expect((await fetch(`${apiUrl}/public/connectors/inválido`)).status).toBe(400);

    const svg = await operatorA.request<string>(
      'GET',
      `/admin/stations/${stationA.stationId}/connectors/1/qr.svg`,
    );
    expect(svg.status).toBe(200);
    expect(svg.headers.get('content-type')).toContain('image/svg+xml');

    expect(
      (await api('PATCH', `/admin/merchants/${a.merchantId}`, { status: 'SUSPENDED' })).status,
    ).toBe(200);
    expect((await fetch(`${apiUrl}/public/connectors/${code}`)).status).toBe(404);
    expect(
      (await api('PATCH', `/admin/merchants/${a.merchantId}`, { status: 'ACTIVE' })).status,
    ).toBe(200);
  });
});

describe('carregador sem comunicação', () => {
  it('fica SEM_COMUNICACAO quando para de mandar mensagens e volta ao responder', async () => {
    const site = await createMerchantWithSite('Posto Silencioso E2E');
    const { identity, charger, stationId } = await connectCharger('E2E-SILENCIO', site.siteId);
    // Simula o silêncio: a última mensagem fica mais antiga que o limite.
    await db().query(
      `update charging_stations set last_message_at = now() - interval '1 hour' where id = $1`,
      [stationId],
    );
    await waitFor(
      async () => (await getStation(identity)).body.connectivity === 'SEM_COMUNICACAO',
      {
        what: 'SEM_COMUNICACAO',
      },
    );
    const marked = await db().query(
      `select count(*)::int as n from audit_log where entity_id = $1 and action = 'station.sem_comunicacao'`,
      [stationId],
    );
    expect(marked.rows[0].n).toBe(1);
    await charger.heartbeat();
    await waitFor(async () => (await getStation(identity)).body.connectivity === 'ONLINE', {
      what: 'ONLINE de novo',
    });
  });
});

describe('limite de tentativas de login', () => {
  it('bloqueia muitas tentativas seguidas com 429', async () => {
    const intruder = new Client();
    intruder.waitOn429 = false;
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push(await intruder.signIn(admin.email, `errada-${i}-xxxxxxxx`));
    }
    expect(statuses).toContain(429);
    expect(statuses.filter((s) => s === 200)).toEqual([]);
  });
});
