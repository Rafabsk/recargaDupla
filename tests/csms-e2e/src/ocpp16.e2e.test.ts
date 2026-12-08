// Etapa 0: valida o CitrineOS v2.1.0 com um carregador OCPP 1.6J simulado
// (CHARGER-001) e prova o mecanismo de eventos que o backend vai usar.
//
// Pré-requisitos: pnpm csms:up && CHARGER_PASSWORD=... pnpm csms:provision
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SimulatedCharger } from '@recargadupla/charger-simulator';
import {
  citrineRest,
  config,
  createIdTag,
  graphql,
  waitFor,
  WebhookReceiver,
} from './csms-client.ts';

if (!config.chargerPassword) {
  throw new Error('Defina CHARGER_PASSWORD com a senha usada em pnpm csms:provision');
}

const chargers: SimulatedCharger[] = [];
function newCharger(overrides: Partial<ConstructorParameters<typeof SimulatedCharger>[0]> = {}) {
  const charger = new SimulatedCharger({
    endpoint: config.wsUrl,
    identity: config.chargerId,
    password: config.chargerPassword,
    meterIntervalMs: 500,
    ...overrides,
  });
  chargers.push(charger);
  return charger;
}

afterEach(async () => {
  while (chargers.length) await chargers.pop()!.disconnect();
  // Dá tempo ao CitrineOS de registrar a desconexão antes do próximo cenário.
  await new Promise((r) => setTimeout(r, 1000));
});

describe('Conexão e autenticação do carregador (Security Profile 1)', () => {
  it('aceita o BootNotification do CHARGER-001 com a senha correta', async () => {
    const charger = newCharger();
    const boot = await charger.start();
    expect(boot.status).toBe('Accepted');
    expect(boot.interval).toBeGreaterThan(0);

    const station = await waitFor(
      async () => {
        const data = await graphql<{
          ChargingStations: { isOnline: boolean; chargePointVendor: string | null }[];
        }>(
          `
            query ($n: String!) {
              ChargingStations(where: { ocppConnectionName: { _eq: $n } }) {
                isOnline
                chargePointVendor
              }
            }
          `,
          { n: config.chargerId },
        );
        const s = data.ChargingStations[0];
        return s?.isOnline ? s : undefined;
      },
      { what: 'carregador online no CitrineOS' },
    );
    expect(station.chargePointVendor).toBe('recargaDupla');
  });

  it('responde ao Heartbeat com a hora do CSMS', async () => {
    const charger = newCharger();
    await charger.start();
    const time = await charger.heartbeat();
    expect(Math.abs(Date.parse(time) - Date.now())).toBeLessThan(60_000);
  });

  it('recusa o carregador com senha errada', async () => {
    const charger = newCharger({ password: 'senha-errada-0000000' });
    await expect(charger.start()).rejects.toThrow();
  });

  it('recusa um identificador não cadastrado', async () => {
    const charger = newCharger({ identity: `DESCONHECIDO-${randomUUID().slice(0, 8)}` });
    await expect(charger.start()).rejects.toThrow();
  });
});

describe('Eventos do CitrineOS para sistemas externos (OCPPRouter subscriptions)', () => {
  const webhook = new WebhookReceiver();
  beforeAll(() => webhook.start(config.chargerId));
  afterAll(() => webhook.stop());

  it('entrega conexão, BootNotification e StatusNotification por webhook', async () => {
    const charger = newCharger();
    await charger.start();
    await waitFor(() => webhook.events.find((e) => e.event === 'connected'), {
      what: 'evento connected',
    });
    const statuses = await waitFor(
      () => {
        const s = webhook.inboundActions().filter((a) => a.action === 'StatusNotification');
        return s.length >= 2 ? s : undefined;
      },
      { what: 'StatusNotification por webhook' },
    );
    expect(statuses.map((s) => s.payload.connectorId)).toEqual(expect.arrayContaining([0, 1]));
    expect(webhook.inboundActions().some((a) => a.action === 'BootNotification')).toBe(true);
  });

  it('completa uma recarga iniciada e encerrada remotamente, com medições', async () => {
    const charger = newCharger();
    await charger.start();
    const idTag = `RDTEST${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`;
    await createIdTag(idTag);
    const before = webhook.events.length;

    // 1. Comando de início pela API REST do CitrineOS.
    const start = await citrineRest<{ success: boolean }[]>(
      'POST',
      '/ocpp/1.6/evdriver/remoteStartTransaction',
      { identifier: config.chargerId },
      { connectorId: 1, idTag },
    );
    expect(start.status).toBe(200);
    // A API confirma só o ENVIO do comando; a recarga ainda não começou.
    expect(start.body[0]?.success).toBe(true);

    // 2. A confirmação operacional vem do carregador: StartTransaction.
    const started = await waitFor(
      () =>
        webhook
          .inboundActions()
          .find((a) => a.action === 'StartTransaction' && a.payload.idTag === idTag),
      { what: 'StartTransaction do carregador' },
    );
    expect(started.payload.connectorId).toBe(1);
    const tx = await waitFor(() => charger.activeTransaction, { what: 'transactionId' });
    expect(tx.transactionId).toBeGreaterThan(0);

    // 3. Medições chegam enquanto carrega.
    const meters = await waitFor(
      () => {
        const m = webhook
          .inboundActions()
          .filter(
            (a) => a.action === 'MeterValues' && a.payload.transactionId === tx.transactionId,
          );
        return m.length >= 3 ? m : undefined;
      },
      { what: '3 MeterValues' },
    );
    expect(meters.length).toBeGreaterThanOrEqual(3);

    // 4. Comando de parada e confirmação pelo carregador.
    const stop = await citrineRest<{ success: boolean }[]>(
      'POST',
      '/ocpp/1.6/evdriver/remoteStopTransaction',
      { identifier: config.chargerId },
      { transactionId: tx.transactionId },
    );
    expect(stop.body[0]?.success).toBe(true);
    const stopped = await waitFor(
      () =>
        webhook
          .inboundActions()
          .find(
            (a) => a.action === 'StopTransaction' && a.payload.transactionId === tx.transactionId,
          ),
      { what: 'StopTransaction do carregador' },
    );
    expect(stopped.payload.reason).toBe('Remote');
    const energyWh = (stopped.payload.meterStop as number) - tx.meterStartWh;
    expect(energyWh).toBeGreaterThan(0);

    // 5. O CitrineOS registrou a transação encerrada com a energia medida.
    const stored = await waitFor(
      async () => {
        const data = await graphql<{
          Transactions: { isActive: boolean; totalKwh: number | null }[];
        }>(
          `
            query ($id: String!, $station: String!) {
              Transactions(
                where: {
                  transactionId: { _eq: $id }
                  ChargingStation: { ocppConnectionName: { _eq: $station } }
                }
                order_by: { id: desc }
                limit: 1
              ) {
                isActive
                totalKwh
              }
            }
          `,
          // No OCPP 1.6 o CitrineOS numera as transações por carregador.
          { id: String(tx.transactionId), station: config.chargerId },
        );
        const t = data.Transactions[0];
        return t && !t.isActive ? t : undefined;
      },
      { what: 'transação encerrada no CitrineOS' },
    );
    expect(stored.totalKwh).toBeCloseTo(energyWh / 1000, 2);

    // O CSMS também reporta por webhook os comandos que enviou.
    const sent = webhook.events.slice(before).filter((e) => e.origin === 'csms');
    expect(sent.some((e) => e.message?.includes('RemoteStartTransaction'))).toBe(true);
  });

  it('carregador que recusa o início não gera transação', async () => {
    const charger = newCharger({ remoteStartBehavior: 'reject' });
    await charger.start();
    const idTag = `RDTEST${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`;
    await createIdTag(idTag);
    await citrineRest(
      'POST',
      '/ocpp/1.6/evdriver/remoteStartTransaction',
      {
        identifier: config.chargerId,
      },
      { connectorId: 1, idTag },
    );

    const reply = await waitFor(
      () => webhook.events.find((e) => e.origin === 'cs' && e.message?.includes('"Rejected"')),
      { what: 'resposta Rejected do carregador' },
    );
    expect(reply).toBeDefined();
    await new Promise((r) => setTimeout(r, 2000));
    expect(
      webhook
        .inboundActions()
        .some((a) => a.action === 'StartTransaction' && a.payload.idTag === idTag),
    ).toBe(false);
  });

  it('idTag desconhecido é recusado pelo CSMS no StartTransaction', async () => {
    const charger = newCharger();
    await charger.start();
    const idTag = `RDNOPE${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`;
    await citrineRest(
      'POST',
      '/ocpp/1.6/evdriver/remoteStartTransaction',
      {
        identifier: config.chargerId,
      },
      { connectorId: 1, idTag },
    );
    const stopped = await waitFor(
      () =>
        webhook
          .inboundActions()
          .find((a) => a.action === 'StopTransaction' && a.payload.idTag === idTag),
      { what: 'StopTransaction por DeAuthorized' },
    );
    expect(stopped.payload.reason).toBe('DeAuthorized');
  });
});
