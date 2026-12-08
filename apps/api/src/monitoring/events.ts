// Eventos ao vivo para os painéis. São avisos de mudança (o painel relê pela
// API REST, que é a fonte da verdade). Publicados com pg_notify dentro da
// transação: só chegam se ela for confirmada, e chegam a todas as instâncias.
import { sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/database.js';

export const EVENTS_CHANNEL = 'rd_events';

export type LiveEventType = 'station' | 'connector' | 'session';

export interface LiveEvent {
  type: LiveEventType;
  stationId: string;
  merchantId: string | null;
  sessionId?: string | null;
  at: string;
}

/** Publica um aviso sobre um carregador (e opcionalmente uma sessão dele). */
export async function notifyStation(
  tx: DbOrTx,
  stationId: string,
  type: LiveEventType,
  sessionId: string | null = null,
): Promise<void> {
  await tx.execute(sql`
    select pg_notify(
      ${EVENTS_CHANNEL},
      json_build_object(
        'type', ${type}::text,
        'stationId', cs.id,
        'merchantId', s.merchant_id,
        'sessionId', ${sessionId}::uuid,
        'at', now()
      )::text
    )
    from charging_stations cs
    left join sites s on s.id = cs.site_id
    where cs.id = ${stationId}::uuid
  `);
}
