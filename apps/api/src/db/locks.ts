import { sql } from 'drizzle-orm';
import type { Tx } from './database.js';

/**
 * Serializa, dentro da transação, todo processamento que altera o estado de
 * um carregador e das suas sessões (webhook, API e reconciliação).
 */
export async function lockStation(tx: Tx, ocppIdentity: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'station:' + ocppIdentity}, 0))`,
  );
}
