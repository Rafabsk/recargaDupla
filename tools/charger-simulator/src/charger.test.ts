// Testes do simulador contra um CSMS de teste mínimo (servidor da ocpp-rpc),
// sem Docker. Validam que o simulador fala OCPP 1.6J corretamente; a
// integração real com o CitrineOS é coberta em tests/csms-e2e.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { RPCServer } from 'ocpp-rpc';
import { SimulatedCharger } from './charger.ts';

type Call = { action: string; params: Record<string, unknown> };

let server: InstanceType<typeof RPCServer>;
let endpoint: string;
let calls: Call[];
let serverClient: { call: (action: string, params: unknown) => Promise<unknown> } | undefined;
let nextTxId: number;

beforeEach(async () => {
  calls = [];
  nextTxId = 100;
  server = new RPCServer({ protocols: ['ocpp1.6'], strictMode: true } as never);
  server.auth((accept, _reject, handshake) => {
    accept({ identity: handshake.identity });
  });
  server.on('client', (client) => {
    serverClient = client;
    const record =
      (response: (p: Record<string, unknown>) => unknown) =>
      async ({ method, params }: { method: string; params: Record<string, unknown> }) => {
        calls.push({ action: method, params });
        return response(params);
      };
    client.handle(
      'BootNotification',
      record(() => ({ status: 'Accepted', interval: 300, currentTime: new Date().toISOString() })),
    );
    client.handle(
      'Heartbeat',
      record(() => ({ currentTime: new Date().toISOString() })),
    );
    client.handle(
      'StatusNotification',
      record(() => ({})),
    );
    client.handle(
      'MeterValues',
      record(() => ({})),
    );
    client.handle(
      'StartTransaction',
      record(() => ({ transactionId: nextTxId++, idTagInfo: { status: 'Accepted' } })),
    );
    client.handle(
      'StopTransaction',
      record(() => ({ idTagInfo: { status: 'Accepted' } })),
    );
    client.handle(
      'Authorize',
      record(() => ({ idTagInfo: { status: 'Accepted' } })),
    );
  });
  const http = await server.listen(0, '127.0.0.1');
  endpoint = `ws://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await server.close({ force: true });
  serverClient = undefined;
});

function makeCharger(overrides: Partial<ConstructorParameters<typeof SimulatedCharger>[0]> = {}) {
  return new SimulatedCharger({
    endpoint,
    identity: 'CHARGER-001',
    meterIntervalMs: 50,
    ...overrides,
  });
}

async function until<T>(fn: () => T | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('SimulatedCharger OCPP 1.6J', () => {
  it('envia BootNotification e status Available para os conectores 0 e 1', async () => {
    const charger = makeCharger();
    const boot = await charger.start();
    expect(boot.status).toBe('Accepted');
    const statuses = calls.filter((c) => c.action === 'StatusNotification');
    expect(statuses.map((s) => [s.params.connectorId, s.params.status])).toEqual([
      [0, 'Available'],
      [1, 'Available'],
    ]);
    await charger.disconnect();
  });

  it('inicia por comando remoto, mede energia crescente e encerra por comando remoto', async () => {
    const charger = makeCharger();
    await charger.start();
    const start = await serverClient!.call('RemoteStartTransaction', {
      connectorId: 1,
      idTag: 'TAG1',
    });
    expect(start).toEqual({ status: 'Accepted' });

    const tx = await until(() => charger.activeTransaction);
    expect(tx.transactionId).toBe(100);
    expect(charger.currentStatus).toBe('Charging');

    await until(() =>
      calls.filter((c) => c.action === 'MeterValues').length >= 3 ? true : undefined,
    );
    const energies = calls
      .filter((c) => c.action === 'MeterValues')
      .map((c) => {
        const mv = (
          c.params.meterValue as { sampledValue: { measurand: string; value: string }[] }[]
        )[0]!;
        return Number(
          mv.sampledValue.find((s) => s.measurand === 'Energy.Active.Import.Register')!.value,
        );
      });
    expect(energies[1]!).toBeGreaterThan(energies[0]!);

    const stop = await serverClient!.call('RemoteStopTransaction', { transactionId: 100 });
    expect(stop).toEqual({ status: 'Accepted' });
    const stopCall = await until(() => calls.find((c) => c.action === 'StopTransaction'));
    expect(stopCall.params.reason).toBe('Remote');
    expect(stopCall.params.meterStop as number).toBeGreaterThan(tx.meterStartWh);
    await until(() => (charger.currentStatus === 'Available' ? true : undefined));
    await charger.disconnect();
  });

  it('recusa início remoto quando configurado para rejeitar', async () => {
    const charger = makeCharger({ remoteStartBehavior: 'reject' });
    await charger.start();
    const res = await serverClient!.call('RemoteStartTransaction', { idTag: 'TAG1' });
    expect(res).toEqual({ status: 'Rejected' });
    expect(calls.some((c) => c.action === 'StartTransaction')).toBe(false);
    await charger.disconnect();
  });

  it('aceita o início mas não inicia a transação no modo de falha silenciosa', async () => {
    const charger = makeCharger({ remoteStartBehavior: 'accept-without-starting' });
    await charger.start();
    const res = await serverClient!.call('RemoteStartTransaction', { idTag: 'TAG1' });
    expect(res).toEqual({ status: 'Accepted' });
    await new Promise((r) => setTimeout(r, 200));
    expect(calls.some((c) => c.action === 'StartTransaction')).toBe(false);
    await charger.disconnect();
  });

  it('recusa parar uma transação que não existe', async () => {
    const charger = makeCharger();
    await charger.start();
    const res = await serverClient!.call('RemoteStopTransaction', { transactionId: 999 });
    expect(res).toEqual({ status: 'Rejected' });
    await charger.disconnect();
  });

  it('encerra com EVDisconnected quando o cabo é desconectado', async () => {
    const charger = makeCharger();
    await charger.start();
    await serverClient!.call('RemoteStartTransaction', { connectorId: 1, idTag: 'TAG1' });
    await until(() => charger.activeTransaction);
    await charger.unplug();
    const stopCall = await until(() => calls.find((c) => c.action === 'StopTransaction'));
    expect(stopCall.params.reason).toBe('EVDisconnected');
    await charger.disconnect();
  });
  it('inicia transação local (RFID) sem comando remoto', async () => {
    const charger = makeCharger();
    await charger.start();
    await charger.startLocalTransaction(1, 'LOCAL1');
    expect(charger.activeTransaction?.idTag).toBe('LOCAL1');
    expect(calls.find((c) => c.action === 'StartTransaction')?.params.idTag).toBe('LOCAL1');
    await expect(charger.startLocalTransaction(1, 'LOCAL2')).rejects.toThrow();
    await charger.unplug();
    await charger.disconnect();
  });
});
