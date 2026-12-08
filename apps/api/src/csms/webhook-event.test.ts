import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  meterValuesReq,
  startTransactionConf,
  startTransactionReq,
  stopTransactionReq,
  energyRegisterWh,
} from './ocpp16/messages.js';
import {
  InvalidWebhookEvent,
  normalizeWebhookEvent,
  type NormalizedFrameEvent,
} from './webhook-event.js';

// Eventos reais entregues pelo OCPPRouter do CitrineOS v2.1.0 numa sessão
// completa com o simulador (conexão, boot, partida remota, medições, parada).
const fixture: unknown[] = JSON.parse(
  readFileSync(
    new URL('./__fixtures__/citrineos-2.1.0-ocpp16-sessao.json', import.meta.url),
    'utf8',
  ),
);
const at = new Date('2026-12-08T12:00:00Z');
const frames = fixture
  .map((e) => normalizeWebhookEvent(e, at))
  .filter((e): e is NormalizedFrameEvent => e.kind === 'frame');

describe('normalizeWebhookEvent com eventos reais do CitrineOS', () => {
  it('normaliza todos os eventos capturados', () => {
    const all = fixture.map((e) => normalizeWebhookEvent(e, at));
    expect(all[0]).toMatchObject({ kind: 'connection', connected: true, station: 'CHARGER-001' });
    expect(all.at(-1)).toMatchObject({ kind: 'connection', connected: false });
    expect(frames.length).toBe(fixture.length - 2);
  });

  it('gera chaves de deduplicação únicas por direção e tipo', () => {
    const keys = new Set(frames.map((f) => f.dedupKey));
    expect(keys.size).toBe(frames.length);
  });

  it('obtém a ação das respostas pelo info.action', () => {
    const result = frames.find(
      (f) => f.origin === 'csms' && f.frameType === 3 && f.action === 'StartTransaction',
    );
    expect(result).toBeDefined();
    expect(startTransactionConf.parse(result!.payload).idTagInfo.status).toBe('Accepted');
    const call = frames.find((f) => f.messageId === result!.messageId && f.frameType === 2);
    expect(call?.origin).toBe('cs');
    expect(startTransactionReq.parse(call!.payload).meterStart).toBe(1_000_000);
  });

  it('distingue o comando enviado pelo CSMS da resposta do carregador', () => {
    const sent = frames.find((f) => f.action === 'RemoteStartTransaction' && f.frameType === 2);
    const answer = frames.find((f) => f.action === 'RemoteStartTransaction' && f.frameType === 3);
    expect(sent?.origin).toBe('csms');
    expect(answer?.origin).toBe('cs');
    expect(answer?.messageId).toBe(sent?.messageId);
    expect(answer?.payload).toEqual({ status: 'Accepted' });
  });

  it('lê medições e parada com o esquema OCPP 1.6', () => {
    const meters = frames.filter((f) => f.origin === 'cs' && f.action === 'MeterValues');
    expect(meters.length).toBeGreaterThanOrEqual(3);
    const readings = meters.map((m) =>
      energyRegisterWh(meterValuesReq.parse(m.payload).meterValue[0]!),
    );
    expect(readings.every((r) => typeof r === 'number')).toBe(true);
    const stop = frames.find((f) => f.origin === 'cs' && f.action === 'StopTransaction');
    const parsed = stopTransactionReq.parse(stop!.payload);
    expect(parsed.reason).toBe('Remote');
    expect(parsed.meterStop).toBe(readings.at(-1));
  });

  it('recusa corpos fora do formato', () => {
    const bad = [
      null,
      {},
      { ocppConnectionName: 'X', event: 'outro' },
      { ocppConnectionName: 'X', event: 'message', origin: 'cs', message: 'não é json' },
      { ocppConnectionName: 'X', event: 'message', origin: 'cs', message: '[9,"a",{}]' },
      { ocppConnectionName: 'X', event: 'message', origin: 'cs', message: '[2,"a",{}]' },
      { ocppConnectionName: 'X', event: 'message', message: '[2,"a","Heartbeat",{}]' },
    ];
    for (const body of bad)
      expect(() => normalizeWebhookEvent(body, at)).toThrow(InvalidWebhookEvent);
  });

  it('normaliza CALLERROR', () => {
    const ev = normalizeWebhookEvent(
      {
        ocppConnectionName: 'X',
        event: 'message',
        origin: 'cs',
        message: '[4,"m1","NotSupported","sem suporte",{}]',
        info: { action: 'RemoteStartTransaction', type: '4' },
      },
      at,
    );
    expect(ev).toMatchObject({
      frameType: 4,
      action: 'RemoteStartTransaction',
      payload: { errorCode: 'NotSupported' },
    });
  });
});

describe('energyRegisterWh', () => {
  const ts = new Date();
  it('usa Wh por padrão e converte kWh', () => {
    expect(energyRegisterWh({ timestamp: ts, sampledValue: [{ value: '1234.4' }] })).toBe(1234);
    expect(
      energyRegisterWh({
        timestamp: ts,
        sampledValue: [{ value: '1.5', unit: 'kWh', measurand: 'Energy.Active.Import.Register' }],
      }),
    ).toBe(1500);
  });

  it('ignora outras grandezas, fases e valores inválidos', () => {
    expect(
      energyRegisterWh({
        timestamp: ts,
        sampledValue: [
          { value: '7400', measurand: 'Power.Active.Import', unit: 'W' },
          { value: '10', phase: 'L1' },
          { value: 'abc' },
        ],
      }),
    ).toBeUndefined();
  });
});
