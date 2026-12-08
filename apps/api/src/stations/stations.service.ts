import { randomInt } from 'node:crypto';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { CSMS_PORT, type CsmsPort } from '../csms/csms.port.js';
import { DATABASE, type Database } from '../db/database.js';
import { chargingStations, connectors, type ChargingStation } from '../db/schema.js';

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.:';

export interface RegisterStationRequest {
  ocppIdentity: string;
  connectorCount: number;
  password?: string | undefined;
}

export function webhookUrl(config: AppConfig): string {
  return `${config.CSMS_WEBHOOK_BASE_URL.replace(/\/+$/, '')}/csms/webhook/${config.CSMS_WEBHOOK_SECRET}`;
}

@Injectable()
export class StationsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CSMS_PORT) private readonly csms: CsmsPort,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * Cadastra (ou atualiza) um carregador OCPP 1.6J no CSMS e no backend e
   * garante a assinatura de eventos. Devolve a senha só quando foi gerada aqui.
   */
  async register(req: RegisterStationRequest): Promise<{
    station: ChargingStation;
    generatedPassword: string | null;
    subscriptionCreated: boolean;
  }> {
    const [existing] = await this.db
      .select()
      .from(chargingStations)
      .where(eq(chargingStations.ocppIdentity, req.ocppIdentity));
    if (existing && existing.protocol !== 'ocpp1.6') {
      throw new ConflictException('Carregador já cadastrado com outro protocolo');
    }
    const generatedPassword = req.password ? null : generatePassword();
    const password = req.password ?? generatedPassword!;
    const connectorIds = Array.from({ length: req.connectorCount }, (_, i) => i + 1);

    await this.csms.registerStation({
      ocppIdentity: req.ocppIdentity,
      protocol: 'ocpp1.6',
      connectorIds,
      password,
    });

    const station = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(chargingStations)
        .values({ ocppIdentity: req.ocppIdentity, protocol: 'ocpp1.6' })
        .onConflictDoUpdate({
          target: chargingStations.ocppIdentity,
          set: { updatedAt: new Date() },
        })
        .returning();
      for (const connectorId of connectorIds) {
        await tx
          .insert(connectors)
          .values({ stationId: row!.id, connectorId })
          .onConflictDoNothing({ target: [connectors.stationId, connectors.connectorId] });
      }
      await this.audit.record(
        {
          actorType: 'internal_api',
          action: existing ? 'station.atualizado' : 'station.cadastrado',
          entityType: 'charging_station',
          entityId: row!.id,
          // Nunca registrar a senha.
          data: {
            ocppIdentity: req.ocppIdentity,
            connectorIds,
            senhaGerada: generatedPassword !== null,
          },
        },
        tx,
      );
      return row!;
    });

    const subscription = await this.ensureSubscription(station);
    return { station, generatedPassword, subscriptionCreated: subscription.created };
  }

  async ensureSubscription(station: ChargingStation): Promise<{ created: boolean }> {
    const result = await this.csms.ensureEventSubscription(
      station.ocppIdentity,
      webhookUrl(this.config),
    );
    await this.db
      .update(chargingStations)
      .set({ csmsSubscriptionId: result.subscriptionId, subscriptionCheckedAt: new Date() })
      .where(eq(chargingStations.id, station.id));
    if (result.created) {
      await this.audit.record({
        actorType: 'system',
        action: 'station.assinatura_eventos_criada',
        entityType: 'charging_station',
        entityId: station.id,
        data: { subscriptionId: result.subscriptionId },
      });
    }
    return { created: result.created };
  }

  async findByIdentity(ocppIdentity: string): Promise<ChargingStation | undefined> {
    const [row] = await this.db
      .select()
      .from(chargingStations)
      .where(eq(chargingStations.ocppIdentity, ocppIdentity));
    return row;
  }

  async describe(ocppIdentity: string) {
    const station = await this.findByIdentity(ocppIdentity);
    if (!station) return undefined;
    const rows = await this.db
      .select()
      .from(connectors)
      .where(eq(connectors.stationId, station.id));
    return { ...station, connectors: rows.sort((a, b) => a.connectorId - b.connectorId) };
  }
}

function generatePassword(): string {
  let out = '';
  for (let i = 0; i < 32; i++) out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return out;
}
