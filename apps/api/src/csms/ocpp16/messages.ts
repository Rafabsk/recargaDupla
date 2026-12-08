// Esquemas das mensagens OCPP 1.6J que o backend lê. Validam o que vem do
// CitrineOS antes de qualquer efeito no banco; campos desconhecidos são
// preservados no inbox (coluna raw) e ignorados aqui.
import { z } from 'zod';

const dateTime = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const idToken = z.string().min(1).max(20);

export const bootNotificationReq = z.object({
  chargePointVendor: z.string().max(20),
  chargePointModel: z.string().max(20),
  chargePointSerialNumber: z.string().max(25).optional(),
  firmwareVersion: z.string().max(50).optional(),
});

export const statusNotificationReq = z.object({
  connectorId: z.number().int().min(0),
  errorCode: z.string(),
  status: z.enum([
    'Available',
    'Preparing',
    'Charging',
    'SuspendedEVSE',
    'SuspendedEV',
    'Finishing',
    'Reserved',
    'Unavailable',
    'Faulted',
  ]),
  timestamp: dateTime.optional(),
});

export const startTransactionReq = z.object({
  connectorId: z.number().int().min(1),
  idTag: idToken,
  meterStart: z.number().int(),
  reservationId: z.number().int().optional(),
  timestamp: dateTime,
});

const idTagInfo = z.object({
  status: z.enum(['Accepted', 'Blocked', 'Expired', 'Invalid', 'ConcurrentTx']),
});

export const startTransactionConf = z.object({
  idTagInfo,
  transactionId: z.number().int(),
});

const sampledValue = z.object({
  value: z.string(),
  context: z.string().optional(),
  format: z.string().optional(),
  measurand: z.string().optional(),
  phase: z.string().optional(),
  location: z.string().optional(),
  unit: z.string().optional(),
});

const meterValue = z.object({
  timestamp: dateTime,
  sampledValue: z.array(sampledValue).min(1),
});
export type MeterValue = z.infer<typeof meterValue>;

export const meterValuesReq = z.object({
  connectorId: z.number().int().min(0),
  transactionId: z.number().int().optional(),
  meterValue: z.array(meterValue).min(1),
});

export const stopTransactionReq = z.object({
  idTag: idToken.optional(),
  meterStop: z.number().int(),
  timestamp: dateTime,
  transactionId: z.number().int(),
  reason: z.string().optional(),
  transactionData: z.array(meterValue).optional(),
});

export const remoteStartTransactionReq = z.object({
  connectorId: z.number().int().optional(),
  idTag: idToken,
});

export const remoteStopTransactionReq = z.object({
  transactionId: z.number().int(),
});

export const remoteCommandConf = z.object({
  status: z.enum(['Accepted', 'Rejected']),
});

const ENERGY_REGISTER = 'Energy.Active.Import.Register';

/**
 * Leitura total do medidor de energia (Wh) num MeterValue, se houver. Pela
 * especificação 1.6, measurand ausente significa Energy.Active.Import.Register
 * e unidade ausente significa Wh. Leituras por fase são ignoradas.
 */
export function energyRegisterWh(value: MeterValue): number | undefined {
  for (const sample of value.sampledValue) {
    if ((sample.measurand ?? ENERGY_REGISTER) !== ENERGY_REGISTER) continue;
    if (sample.phase) continue;
    if (sample.format === 'SignedData') continue;
    const n = Number(sample.value);
    if (!Number.isFinite(n)) continue;
    const unit = sample.unit ?? 'Wh';
    if (unit === 'Wh') return Math.round(n);
    if (unit === 'kWh') return Math.round(n * 1000);
  }
  return undefined;
}
