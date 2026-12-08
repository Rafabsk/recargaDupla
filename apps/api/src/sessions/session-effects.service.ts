// Executa, depois do commit, os efeitos externos decididos pelo ciclo de vida
// da sessão. Falhas aqui não perdem nada: a reconciliação refaz o que faltar
// (idTag não bloqueado, transação tardia ainda ativa).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { CSMS_PORT, type CsmsPort } from '../csms/csms.port.js';
import { DATABASE, type Database } from '../db/database.js';
import { chargingSessions } from '../db/schema.js';
import type { SessionEffect } from './session-lifecycle.service.js';

@Injectable()
export class SessionEffectsService {
  private readonly logger = new Logger('SessionEffects');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CSMS_PORT) private readonly csms: CsmsPort,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async run(effects: SessionEffect[]): Promise<void> {
    for (const effect of effects) {
      try {
        await this.runOne(effect);
      } catch (err) {
        this.logger.warn(
          `Efeito ${effect.type} da sessão ${effect.sessionId} falhou: ${String(err)}`,
        );
      }
    }
  }

  private async runOne(effect: SessionEffect): Promise<void> {
    if (effect.type === 'blockIdTag') {
      await this.csms.blockIdTag(effect.idTag);
      await this.db
        .update(chargingSessions)
        .set({ idTagBlockedAt: new Date() })
        .where(eq(chargingSessions.id, effect.sessionId));
      return;
    }
    const result = await this.csms.requestStop({
      ocppIdentity: effect.ocppIdentity,
      transactionId: effect.transactionId,
    });
    await this.db
      .update(chargingSessions)
      .set({ stopRequestedAt: new Date() })
      .where(eq(chargingSessions.id, effect.sessionId));
    await this.audit.record({
      actorType: 'system',
      action: 'csms.remote_stop_enviado',
      entityType: 'charging_session',
      entityId: effect.sessionId,
      data: { transactionId: effect.transactionId, reason: effect.reason, dispatch: result },
    });
  }
}
