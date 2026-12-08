// Normalização do corpo que o OCPPRouter do CitrineOS v2.1.0 envia às
// assinaturas (ver docs/adr/0002). Formato verificado com eventos reais
// capturados (src/csms/__fixtures__).
import { z } from 'zod';

const webhookBody = z.object({
  ocppConnectionName: z.string().min(1).max(64),
  event: z.enum(['connected', 'closed', 'message']),
  origin: z.enum(['cs', 'csms']).optional(),
  message: z.string().optional(),
  info: z
    .object({
      correlationId: z.string().optional(),
      origin: z.string().optional(),
      timestamp: z.string().optional(),
      protocol: z.string().optional(),
      action: z.string().optional(),
      type: z.string().optional(),
    })
    .partial()
    .optional(),
});

export type FrameType = 2 | 3 | 4;

export interface NormalizedConnectionEvent {
  kind: 'connection';
  station: string;
  connected: boolean;
  dedupKey: string;
  raw: unknown;
}

export interface NormalizedFrameEvent {
  kind: 'frame';
  station: string;
  /** cs = enviado pelo carregador; csms = enviado pelo CitrineOS. */
  origin: 'cs' | 'csms';
  frameType: FrameType;
  messageId: string;
  /** Ação OCPP. Nos quadros de resposta (3/4) vem de info.action. */
  action: string | null;
  payload: Record<string, unknown>;
  csmsTimestamp: Date | null;
  dedupKey: string;
  raw: unknown;
}

export type NormalizedEvent = NormalizedConnectionEvent | NormalizedFrameEvent;

export class InvalidWebhookEvent extends Error {}

export function frameDedupKey(
  station: string,
  origin: string,
  frameType: number,
  messageId: string,
): string {
  return `${station}|${origin}|${frameType}|${messageId}`;
}

/**
 * Converte o corpo recebido em evento normalizado. Lança InvalidWebhookEvent
 * para corpos que não seguem o formato esperado.
 */
export function normalizeWebhookEvent(body: unknown, receivedAt: Date): NormalizedEvent {
  const parsed = webhookBody.safeParse(body);
  if (!parsed.success) throw new InvalidWebhookEvent('corpo do webhook fora do formato');
  const ev = parsed.data;

  if (ev.event !== 'message') {
    return {
      kind: 'connection',
      station: ev.ocppConnectionName,
      connected: ev.event === 'connected',
      // Eventos de conexão não têm identificador; a ordem é dada pelo recebimento.
      dedupKey: `${ev.ocppConnectionName}|${ev.event}|${receivedAt.toISOString()}`,
      raw: body,
    };
  }

  if (!ev.message || !ev.origin) throw new InvalidWebhookEvent('mensagem sem quadro ou origem');
  let frame: unknown;
  try {
    frame = JSON.parse(ev.message);
  } catch {
    throw new InvalidWebhookEvent('quadro OCPP-J não é JSON');
  }
  if (!Array.isArray(frame) || typeof frame[1] !== 'string') {
    throw new InvalidWebhookEvent('quadro OCPP-J inválido');
  }
  const frameType = frame[0];
  const messageId = frame[1];
  let action: string | null;
  let payload: unknown;
  if (frameType === 2) {
    if (typeof frame[2] !== 'string') throw new InvalidWebhookEvent('CALL sem ação');
    action = frame[2];
    payload = frame[3];
  } else if (frameType === 3) {
    action = ev.info?.action ?? null;
    payload = frame[2];
  } else if (frameType === 4) {
    action = ev.info?.action ?? null;
    payload = { errorCode: frame[2], errorDescription: frame[3], errorDetails: frame[4] };
  } else {
    throw new InvalidWebhookEvent(`tipo de quadro desconhecido: ${String(frameType)}`);
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new InvalidWebhookEvent('payload OCPP não é objeto');
  }

  const ts = ev.info?.timestamp ? new Date(ev.info.timestamp) : null;
  return {
    kind: 'frame',
    station: ev.ocppConnectionName,
    origin: ev.origin,
    frameType,
    messageId,
    action,
    payload: payload as Record<string, unknown>,
    csmsTimestamp: ts && !Number.isNaN(ts.getTime()) ? ts : null,
    dedupKey: frameDedupKey(ev.ocppConnectionName, ev.origin, frameType, messageId),
    raw: body,
  };
}
