// Consulta pública do QR Code do conector, usada pelo app e pelo fluxo web
// do motorista. Mostra só o necessário para decidir se dá para carregar.
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { Public } from '../auth/decorators.js';
import { DATABASE, type Database } from '../db/database.js';
import {
  ACTIVE_SESSION_STATES,
  chargingSessions,
  chargingStations,
  connectors,
  merchants,
  sites,
} from '../db/schema.js';
import { isQrCode } from '../stations/qr-code.js';
import { connectivityOf } from '../stations/stations.query.js';

@Controller('public')
@Public()
export class PublicController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('connectors/:code')
  async connector(@Param('code') code: string) {
    const normalized = code.toUpperCase();
    if (!isQrCode(normalized)) throw new BadRequestException('Código de QR inválido');
    const [row] = await this.db
      .select({
        connector: connectors,
        station: chargingStations,
        site: sites,
        merchant: merchants,
      })
      .from(connectors)
      .innerJoin(chargingStations, eq(chargingStations.id, connectors.stationId))
      .innerJoin(sites, eq(sites.id, chargingStations.siteId))
      .innerJoin(merchants, eq(merchants.id, sites.merchantId))
      .where(eq(connectors.qrCode, normalized));
    if (!row || row.merchant.status !== 'ACTIVE')
      throw new NotFoundException('Conector não encontrado');
    const [busy] = await this.db
      .select({ id: chargingSessions.id })
      .from(chargingSessions)
      .where(
        and(
          eq(chargingSessions.stationId, row.station.id),
          eq(chargingSessions.connectorId, row.connector.connectorId),
          inArray(chargingSessions.state, [...ACTIVE_SESSION_STATES]),
        ),
      )
      .limit(1);
    const connectivity = connectivityOf(row.station);
    const status = row.connector.status;
    return {
      code: normalized,
      connectorId: row.connector.connectorId,
      connectorType: row.connector.connectorType,
      maxPowerW: row.connector.maxPowerW,
      status,
      available:
        connectivity === 'ONLINE' && !busy && (status === 'Available' || status === 'Preparing'),
      site: {
        name: row.site.name,
        merchant: row.merchant.tradeName,
        address: `${row.site.street}, ${row.site.number} - ${row.site.district}, ${row.site.city}/${row.site.state}`,
      },
    };
  }
}
