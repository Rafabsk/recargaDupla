import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database, type DbOrTx } from '../db/database.js';
import { auditLog } from '../db/schema.js';

export type AuditActor = 'internal_api' | 'csms' | 'reconciliation' | 'system';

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

  /** Grava na trilha de auditoria. Passe a transação para gravar junto com a mudança. */
  async record(entry: AuditEntry, tx: DbOrTx = this.db): Promise<void> {
    await tx.insert(auditLog).values({
      actorType: entry.actorType,
      actorId: entry.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      data: entry.data ?? null,
    });
  }
}
