// Consultas de leitura de carregadores para os painéis, sempre no escopo do
// usuário (estabelecimento) e com o estado operacional calculado.
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Permission, Principal } from '../auth/permissions.js';
import { assertCan, merchantFilter } from '../auth/scope.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { DATABASE, type Database } from '../db/database.js';
import {
  ACTIVE_SESSION_STATES,
  chargingSessions,
  chargingStations,
  connectors,
  merchants,
  sites,
  type ChargingStation,
} from '../db/schema.js';
import { qrUrl } from './qr-code.js';

export type Connectivity = 'ONLINE' | 'SEM_COMUNICACAO' | 'OFFLINE';

export function connectivityOf(
  station: Pick<ChargingStation, 'online' | 'communicationLostAt'>,
): Connectivity {
  if (!station.online) return 'OFFLINE';
  return station.communicationLostAt ? 'SEM_COMUNICACAO' : 'ONLINE';
}

@Injectable()
export class StationsQuery {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(principal: Principal, permission: Permission = 'stations:read') {
    const rows = await this.db
      .select({ station: chargingStations, site: sites, merchant: merchants })
      .from(chargingStations)
      .leftJoin(sites, eq(sites.id, chargingStations.siteId))
      .leftJoin(merchants, eq(merchants.id, sites.merchantId))
      .where(merchantFilter(principal, permission, sites.merchantId))
      .orderBy(asc(chargingStations.ocppIdentity));
    return this.withConnectors(rows);
  }

  async get(principal: Principal, stationId: string, permission: Permission = 'stations:read') {
    const rows = await this.db
      .select({ station: chargingStations, site: sites, merchant: merchants })
      .from(chargingStations)
      .leftJoin(sites, eq(sites.id, chargingStations.siteId))
      .leftJoin(merchants, eq(merchants.id, sites.merchantId))
      .where(eq(chargingStations.id, stationId));
    const row = rows[0];
    if (!row) throw new NotFoundException('Carregador não encontrado');
    assertCan(principal, permission, row.merchant?.id ?? null);
    return (await this.withConnectors([row]))[0]!;
  }

  /** Estabelecimento dono do carregador (null se ainda sem unidade). */
  async merchantOf(
    stationId: string,
  ): Promise<{ station: ChargingStation; merchantId: string | null }> {
    const [row] = await this.db
      .select({ station: chargingStations, merchantId: sites.merchantId })
      .from(chargingStations)
      .leftJoin(sites, eq(sites.id, chargingStations.siteId))
      .where(eq(chargingStations.id, stationId));
    if (!row) throw new NotFoundException('Carregador não encontrado');
    return row;
  }

  private async withConnectors(
    rows: {
      station: ChargingStation;
      site: typeof sites.$inferSelect | null;
      merchant: typeof merchants.$inferSelect | null;
    }[],
  ) {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.station.id);
    const conns = await this.db
      .select()
      .from(connectors)
      .where(inArray(connectors.stationId, ids))
      .orderBy(asc(connectors.connectorId));
    const active = await this.db
      .select()
      .from(chargingSessions)
      .where(
        and(
          inArray(chargingSessions.stationId, ids),
          inArray(chargingSessions.state, [...ACTIVE_SESSION_STATES]),
        ),
      );
    return rows.map(({ station, site, merchant }) => ({
      id: station.id,
      ocppIdentity: station.ocppIdentity,
      protocol: station.protocol,
      connectivity: connectivityOf(station),
      online: station.online,
      communicationLostAt: station.communicationLostAt,
      lastMessageAt: station.lastMessageAt,
      lastBootAt: station.lastBootAt,
      vendor: station.vendor,
      model: station.model,
      serialNumber: station.serialNumber,
      firmwareVersion: station.firmwareVersion,
      site: site ? { id: site.id, name: site.name, city: site.city, state: site.state } : null,
      merchant: merchant ? { id: merchant.id, tradeName: merchant.tradeName } : null,
      connectors: conns
        .filter((c) => c.stationId === station.id)
        .map((c) => {
          const session = active.find(
            (s) => s.stationId === station.id && s.connectorId === c.connectorId,
          );
          return {
            id: c.id,
            connectorId: c.connectorId,
            connectorType: c.connectorType,
            maxPowerW: c.maxPowerW,
            status: c.status,
            errorCode: c.errorCode,
            statusAt: c.statusAt,
            qrCode: c.qrCode,
            qrUrl: c.qrCode ? qrUrl(this.config.PUBLIC_QR_BASE_URL, c.qrCode) : null,
            activeSession: session
              ? {
                  id: session.id,
                  state: session.state,
                  startedAt: session.startedAt,
                  energyWh:
                    session.lastMeterWh !== null && session.meterStartWh !== null
                      ? session.lastMeterWh - session.meterStartWh
                      : null,
                  authorizationSource: session.authorizationSource,
                }
              : null,
          };
        }),
    }));
  }
}

export type StationView = Awaited<ReturnType<StationsQuery['get']>>;
