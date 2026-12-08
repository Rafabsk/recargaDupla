import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { registerStationSchema } from '@recargadupla/contracts';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators.js';
import type { Principal } from '../auth/permissions.js';
import { parseInput } from '../common/validation.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { DATABASE, type Database } from '../db/database.js';
import { connectors } from '../db/schema.js';
import { MerchantsService } from '../merchants/merchants.service.js';
import { qrSvg, qrUrl } from './qr-code.js';
import { StationsQuery } from './stations.query.js';
import { StationsService } from './stations.service.js';

@Controller('admin/stations')
export class StationsController {
  constructor(
    @Inject(StationsService) private readonly stations: StationsService,
    @Inject(StationsQuery) private readonly query: StationsQuery,
    @Inject(MerchantsService) private readonly merchants: MerchantsService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  @RequirePermission('stations:read')
  list(@CurrentPrincipal() principal: Principal) {
    return this.query.list(principal);
  }

  /** Cadastra o carregador no CitrineOS e no backend. A senha gerada aparece só aqui. */
  @Post()
  @RequirePermission('stations:write')
  async register(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    const input = parseInput(registerStationSchema, body);
    await this.merchants.siteMerchant(input.siteId);
    const result = await this.stations.register(input);
    return {
      station: await this.query.get(principal, result.station.id),
      ...(result.generatedPassword ? { password: result.generatedPassword } : {}),
      subscriptionCreated: result.subscriptionCreated,
    };
  }

  @Get(':id')
  @RequirePermission('stations:read')
  get(@CurrentPrincipal() principal: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.query.get(principal, id);
  }

  @Get(':id/connectors/:connectorId/qr.svg')
  @RequirePermission('stations:read')
  @Header('content-type', 'image/svg+xml; charset=utf-8')
  @Header('cache-control', 'private, max-age=300')
  async qr(
    @CurrentPrincipal() principal: Principal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('connectorId') connectorId: string,
  ) {
    await this.query.get(principal, id);
    const [conn] = await this.db
      .select()
      .from(connectors)
      .where(and(eq(connectors.stationId, id), eq(connectors.connectorId, Number(connectorId))));
    if (!conn?.qrCode) throw new NotFoundException('Conector não encontrado');
    return qrSvg(qrUrl(this.config.PUBLIC_QR_BASE_URL, conn.qrCode));
  }
}
