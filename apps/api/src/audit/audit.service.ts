import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database, type DbOrTx } from '../db/database.js';
import { auditLog } from '../db/schema.js';
import { currentContext } from '../auth/request-context.js';

export type AuditActor = 'user' | 'csms' | 'reconciliation' | 'system';

export interface AuditEntry {
  actorType: AuditActor;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  data?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Grava na trilha de auditoria. Passe a transação para gravar junto com a
   * mudança. Quem, IP e requisição vêm do contexto da requisição corrente.
   */
  async record(entry: AuditEntry, tx: DbOrTx = this.db): Promise<void> {
    const ctx = currentContext();
    await tx.insert(auditLog).values({
      actorType: entry.actorType,
      actorId:
        entry.actorId ?? (entry.actorType === 'user' ? (ctx?.principal?.userId ?? null) : null),
      ip: ctx?.ip ?? null,
      requestId: ctx?.requestId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      data: entry.data ?? null,
    });
  }
}
