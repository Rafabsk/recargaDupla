// Ponta a ponta: backend + CitrineOS + simulador OCPP 1.6J. Cada cenário usa
// um carregador próprio para não interferir nos outros.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SimulatedCharger } from '@recargadupla/charger-simulator';
import {
  api,
  ApiProcess,
  bootstrapAdmin,
  apiEnv,
  apiUrl,
  citrineGraphql,
  closeDb,
  createSession,
  db,
  env,
  getSession,
  getStation,
  idempotencyKey,
  registerStation,
  runMigrations,
  runToExit,
  stationIdOf,
  uniqueStationId,
  waitFor,
  waitForState,
} from './harness.ts';

const SESSIONS = Number(process.env.E2E_SESSIONS ?? '100');
const apiProcess = new ApiProcess();
const chargers: SimulatedCharger[] = [];

type Behavior = 'accept' | 'reject' | 'accept-without-starting';

async function newCharger(prefix: string, behavior: Behavior = 'accept') {
  const identity = uniqueStationId(prefix);
  await registerStation(identity);
  const charger = new SimulatedCharger({
    endpoint: env.wsUrl,
    identity,
    password: env.chargerPassword,
    meterIntervalMs: 300,
    remoteStartBehavior: behavior,
  });
  chargers.push(charger);
  await charger.start();
  await waitFor(
    async () => {
      const res = await getStation(identity);
      return res.body.online && res.body.connectors[0]?.status === 'Available';
    },
    { what: `${identity} online e disponível` },
  );
  return { identity, charger };
}

function captureStop(charger: SimulatedCharger) {
  return new Promise<{ meterStopWh: number; reason: string }>((resolve) =>
    charger.once('transactionStopped', resolve),
  );
}

async function idTagStatus(idTag: string): Promise<string | undefined> {
  const data = await citrineGraphql<{ Authorizations: { status: string }[] }>(
    `query ($t: citext!) { Authorizations(where: { idToken: { _eq: $t } }) { status } }`,
    { t: idTag },
  );
  return data.Authorizations[0]?.status;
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

describe('cadastro e conexão', () => {
  it('cadastra o carregador, cria a assinatura e acompanha boot e status', async () => {
    const { identity } = await newCharger('E2E-CAD');
    const res = await getStation(identity);
    expect(res.body).toMatchObject({
      online: true,
      connectivity: 'ONLINE',
      vendor: 'recargaDupla',
      protocol: 'ocpp1.6',
    });
    expect(res.body.connectors[0]?.qrCode).toMatch(/^[2-9A-HJ-NP-Z]{10}$/);
    const { rows } = await db().query(
      `select csms_subscription_id from charging_stations where ocpp_identity = $1`,
      [identity],
    );
    expect(rows[0].csms_subscription_id).toEqual(expect.any(Number));
  });

  it('recusa chamadas sem sessão e dados inválidos', async () => {
    const anon = await fetch(`${apiUrl}/admin/sessions/00000000-0000-0000-0000-000000000000`);
    expect(anon.status).toBe(401);
    const bad = await api('POST', '/admin/stations', { ocppIdentity: 'com espaço' });
    expect(bad.status).toBe(400);
    const noKey = await api('POST', '/admin/sessions/test', {
      stationId: '00000000-0000-0000-0000-000000000000',
      connectorId: 1,
    });
    expect(noKey.status).toBe(400);
  });
});

describe('sessão de recarga', () => {
  it('só considera iniciada com a confirmação do carregador e fecha com a energia medida', async () => {
    const { identity, charger } = await newCharger('E2E-OK');
    const started = new Promise<{ meterStartWh: number }>((r) =>
      charger.once('transactionStarted', r),
    );
    const key = idempotencyKey();
    const created = await createSession(identity, key);
    expect(created.status).toBe(201);
    expect(['STARTING', 'CHARGING']).toContain(created.body.state);
    const id = created.body.id;

    // Mesma chave e mesmo pedido: mesma sessão. Mesma chave com outro pedido: recusa.
    const replay = await createSession(identity, key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(id);
    const conflict = await api(
      'POST',
      '/admin/sessions/test',
      { stationId: stationIdOf(identity), connectorId: 2 },
      { 'idempotency-key': key },
    );
    expect(conflict.status).toBe(422);
    // Outro pedido no mesmo conector enquanto a sessão está ativa.
    expect((await createSession(identity)).status).toBe(409);

    const charging = await waitForState(id, 'CHARGING');
    const { meterStartWh } = await started;
    expect(charging.csmsTransactionId).toBe(String(charger.activeTransaction?.transactionId));
    expect(charging.meterStartWh).toBe(meterStartWh);
    expect(charging.transitions.map((t) => t.to)).toEqual(['AUTHORIZED', 'STARTING', 'CHARGING']);
    expect(charging.transitions[2]!.source).toBe('csms');

    await waitFor(async () => (await getSession(id)).meterReadingCount >= 3, { what: 'medições' });
    const stopped = captureStop(charger);
    const stopRes = await api<{ state: string }>('POST', `/admin/sessions/${id}/stop`);
    expect(stopRes.status).toBe(202);
    expect(['STOPPING', 'COMPLETED']).toContain(stopRes.body.state);

    const done = await waitForState(id, 'COMPLETED');
    const { meterStopWh, reason } = await stopped;
    expect(reason).toBe('Remote');
    expect(done.meterStopWh).toBe(meterStopWh);
    expect(done.energyWh).toBe(meterStopWh - meterStartWh);
    expect(done.energyWh).toBeGreaterThan(0);
    expect(done.stopReason).toBe('Remote');
    expect(done.transitions.map((t) => t.to)).toEqual([
      'AUTHORIZED',
      'STARTING',
      'CHARGING',
      'STOPPING',
      'SETTLING',
      'COMPLETED',
    ]);
    await waitFor(async () => (await idTagStatus(done.idTag)) === 'Blocked', {
      what: 'idTag bloqueado',
    });

    // Parar de novo é idempotente.
    expect((await api('POST', `/admin/sessions/${id}/stop`)).status).toBe(202);

    const audit = await db().query(
      `select action from audit_log where entity_id = $1 order by id`,
      [id],
    );
    const actions = audit.rows.map((r: { action: string }) => r.action);
    expect(actions).toContain('session.criada');
    expect(actions).toContain('csms.remote_start_enviado');
    expect(actions.filter((a: string) => a === 'session.transition')).toHaveLength(5);
  });

  it('carregador recusa o início: START_FAILED sem transação', async () => {
    const { identity } = await newCharger('E2E-REJ', 'reject');
    const created = await createSession(identity);
    const failed = await waitForState(created.body.id, 'START_FAILED');
    expect(failed.startFailureReason).toBe('CARREGADOR_RECUSOU');
    expect(failed.csmsTransactionId).toBeNull();
    await waitFor(async () => (await idTagStatus(failed.idTag)) === 'Blocked', {
      what: 'idTag bloqueado',
    });
  });

  it('carregador aceita e não inicia: START_FAILED no prazo, e partida tardia é encerrada', async () => {
    const { identity, charger } = await newCharger('E2E-PRAZO', 'accept-without-starting');
    const created = await createSession(identity);
    expect(created.body.state).toBe('STARTING');
    const failed = await waitForState(created.body.id, 'START_FAILED', 20_000);
    expect(failed.startFailureReason).toBe('TEMPO_ESGOTADO');
    await waitFor(async () => (await getSession(failed.id)).idTagBlockedAt, {
      what: 'idTag bloqueado',
    });

    // O carregador tenta iniciar com o idTag depois do prazo: o CSMS recusa
    // (idTag bloqueado), o carregador encerra e o backend registra sem cobrar.
    const stopped = captureStop(charger);
    await charger.startLocalTransaction(1, failed.idTag);
    expect((await stopped).reason).toBe('DeAuthorized');
    const after = await waitFor(
      async () => {
        const s = await getSession(failed.id);
        return s.endedAt ? s : undefined;
      },
      { what: 'fim da transação tardia registrado' },
    );
    expect(after.state).toBe('START_FAILED');
    expect(after.csmsTransactionId).not.toBeNull();
    const anomalies = await db().query(
      `select action from audit_log where entity_id = $1 and action like 'session.%' and action <> 'session.transition'`,
      [failed.id],
    );
    expect(anomalies.rows.map((r: { action: string }) => r.action)).toEqual(
      expect.arrayContaining([
        'session.partida_tardia_recusada',
        'session.fim_transacao_fora_de_sessao',
      ]),
    );
  });

  it('motorista desconecta o cabo: sessão termina sem pedido de parada', async () => {
    const { identity, charger } = await newCharger('E2E-CABO');
    const created = await createSession(identity);
    await waitForState(created.body.id, 'CHARGING');
    const stopped = captureStop(charger);
    await charger.unplug();
    const done = await waitForState(created.body.id, 'COMPLETED');
    expect(done.stopReason).toBe('EVDisconnected');
    expect(done.meterStopWh).toBe((await stopped).meterStopWh);
    expect(done.transitions.map((t) => t.to)).not.toContain('STOPPING');
  });
});

describe('falhas e reconciliação', () => {
  it('fim da recarga com o backend fora do ar é recuperado pela reconciliação', async () => {
    const { identity, charger } = await newCharger('E2E-QUEDA');
    const created = await createSession(identity);
    await waitForState(created.body.id, 'CHARGING');

    await apiProcess.stop();
    const stopped = captureStop(charger);
    await charger.unplug(); // o webhook do StopTransaction se perde
    const { meterStopWh } = await stopped;
    await new Promise((r) => setTimeout(r, 1000));
    await apiProcess.start();

    const done = await waitForState(created.body.id, 'COMPLETED');
    expect(done.meterStopWh).toBe(meterStopWh);
    expect(done.energyWh).toBe(meterStopWh - done.meterStartWh!);
    expect(done.transitions.at(-1)!.source).toBe('reconciliation');
  });

  it('webhook repetido é processado uma vez; segredo errado e corpo inválido são recusados', async () => {
    const { identity } = await newCharger('E2E-DUP');
    const messageId = `dup-${Date.now()}`;
    const event = {
      ocppConnectionName: identity,
      event: 'message',
      origin: 'cs',
      message: JSON.stringify([2, messageId, 'Heartbeat', {}]),
      info: { correlationId: messageId, origin: 'cs', action: 'Heartbeat', type: '2' },
    };
    const post = (secret: string, body: unknown) =>
      fetch(`${apiUrl}/csms/webhook/${secret}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const first = await post(env.webhookSecret, event);
    const second = await post(env.webhookSecret, event);
    expect(await first.json()).toEqual({ ok: true, duplicate: false });
    expect(await second.json()).toEqual({ ok: true, duplicate: true });
    const rows = await db().query(
      `select count(*)::int as n from csms_inbox where message_id = $1`,
      [messageId],
    );
    expect(rows.rows[0].n).toBe(1);

    expect((await post('x'.repeat(48), event)).status).toBe(404);
    expect(
      (await post(env.webhookSecret, { ocppConnectionName: identity, event: 'outro' })).status,
    ).toBe(400);
  });

  it('resposta do CSMS antes do pedido do carregador: o evento espera o par e é aplicado', async () => {
    // Reproduz a entrega fora de ordem que o webhook sem garantia de ordem
    // permite: os quadros seguem o formato real do CitrineOS (ver fixture).
    const { identity } = await newCharger('E2E-ORDEM', 'accept-without-starting');
    const created = await createSession(identity);
    const session = created.body;
    const transactionId = 900_000 + Math.floor(Math.random() * 99_999);
    const startId = `ordem-start-${Date.now()}`;
    const stopId = `ordem-stop-${Date.now()}`;
    const frame = (origin: string, type: number, id: string, action: string, payload: unknown) => ({
      ocppConnectionName: identity,
      event: 'message',
      origin,
      message: JSON.stringify(type === 2 ? [2, id, action, payload] : [3, id, payload]),
      info: {
        correlationId: id,
        origin,
        action,
        type: String(type),
        timestamp: new Date().toISOString(),
      },
    });
    const post = (body: unknown) =>
      fetch(`${apiUrl}/csms/webhook/${env.webhookSecret}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const ts = new Date().toISOString();
    await post(
      frame('cs', 2, stopId, 'StopTransaction', {
        transactionId,
        idTag: session.idTag,
        meterStop: 5_000_120,
        timestamp: ts,
        reason: 'Local',
      }),
    );
    await post(
      frame('csms', 3, startId, 'StartTransaction', {
        idTagInfo: { status: 'Accepted' },
        transactionId,
      }),
    );
    await new Promise((r) => setTimeout(r, 500));
    expect((await getSession(session.id)).state).toBe('STARTING');
    await post(
      frame('cs', 2, startId, 'StartTransaction', {
        connectorId: 1,
        idTag: session.idTag,
        meterStart: 5_000_000,
        timestamp: ts,
      }),
    );
    const done = await waitForState(session.id, 'COMPLETED');
    expect(done.energyWh).toBe(120);
    expect(done.transitions.map((t) => t.to)).toEqual([
      'AUTHORIZED',
      'STARTING',
      'CHARGING',
      'SETTLING',
      'COMPLETED',
    ]);
  });

  it('assinatura de eventos apagada no CSMS é recriada', async () => {
    const { identity } = await newCharger('E2E-ASSIN');
    const { rows } = await db().query(
      `select csms_subscription_id from charging_stations where ocpp_identity = $1`,
      [identity],
    );
    const oldId = rows[0].csms_subscription_id as number;
    const token = await fetch(
      `${process.env.CITRINEOS_API_URL ?? 'http://localhost:8080'}/dev/token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ roles: ['admin'], tenantId: 1 }),
      },
    ).then((r) => r.json() as Promise<{ accessToken: string }>);
    const del = await fetch(
      `${process.env.CITRINEOS_API_URL ?? 'http://localhost:8080'}/ocpprouter/subscription?tenantId=1&id=${oldId}`,
      { method: 'DELETE', headers: { authorization: `Bearer ${token.accessToken}` } },
    );
    expect(del.ok).toBe(true);
    await waitFor(
      async () => {
        const r = await db().query(
          `select csms_subscription_id from charging_stations where ocpp_identity = $1`,
          [identity],
        );
        return r.rows[0].csms_subscription_id !== oldId;
      },
      { what: 'assinatura recriada', timeoutMs: 30_000 },
    );
  });

  it('API não sobe em produção com TEST_NO_PAYMENT ligado', async () => {
    const result = await runToExit(
      ['main.js'],
      apiEnv({
        APP_ENV: 'production',
        TEST_NO_PAYMENT_ENABLED: 'true',
        PORT: String(env.port + 1),
      }),
    );
    expect(result.exitCode).toBe(78);
    expect(result.output).toContain('TEST_NO_PAYMENT_ENABLED não pode ser ativado em produção');
  });
});

describe(`carga: ${SESSIONS} sessões seguidas`, () => {
  it(
    'todas terminam COMPLETED com a energia do carregador e nenhum evento falha',
    async () => {
      const { identity, charger } = await newCharger('E2E-CARGA');
      for (let i = 0; i < SESSIONS; i++) {
        const started = new Promise<{ meterStartWh: number }>((r) =>
          charger.once('transactionStarted', r),
        );
        const created = await createSession(identity);
        expect(created.status, `sessão ${i}`).toBe(201);
        const id = created.body.id;
        await waitForState(id, 'CHARGING');
        const { meterStartWh } = await started;
        await new Promise((r) => setTimeout(r, 350));
        const stopped = captureStop(charger);
        expect((await api('POST', `/admin/sessions/${id}/stop`)).status).toBe(202);
        const { meterStopWh } = await stopped;
        const done = await waitForState(id, 'COMPLETED');
        expect(done.energyWh, `energia da sessão ${i}`).toBe(meterStopWh - meterStartWh);
      }

      const { rows } = await db().query(
        `select s.state, count(*)::int as n from charging_sessions s
           join charging_stations st on st.id = s.station_id
          where st.ocpp_identity = $1 group by s.state`,
        [identity],
      );
      expect(rows).toEqual([{ state: 'COMPLETED', n: SESSIONS }]);
      // Os últimos eventos (status Available etc.) podem ainda estar em processamento.
      await waitFor(
        async () => {
          const r = await db().query(
            `select count(*)::int as n from csms_inbox where station_identity = $1 and status = 'PENDING'`,
            [identity],
          );
          return r.rows[0].n === 0;
        },
        { what: 'inbox sem pendências' },
      );
      const failed = await db().query(
        `select count(*)::int as n from csms_inbox where station_identity = $1 and status = 'FAILED'`,
        [identity],
      );
      expect(failed.rows[0].n).toBe(0);
      const blocked = await db().query(
        `select count(*)::int as n from charging_sessions s join charging_stations st on st.id = s.station_id
          where st.ocpp_identity = $1 and s.id_tag_blocked_at is null`,
        [identity],
      );
      expect(blocked.rows[0].n).toBe(0);
    },
    Math.max(120_000, SESSIONS * 6_000),
  );
});
