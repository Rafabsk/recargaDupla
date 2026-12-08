import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  idempotencyKeySchema,
  sessionListQuerySchema,
  testSessionSchema,
} from '@recargadupla/contracts';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators.js';
import type { Principal } from '../auth/permissions.js';
import { assertCan } from '../auth/scope.js';
import { parseInput } from '../common/validation.js';
import { StationsQuery } from '../stations/stations.query.js';
import { SessionsService } from './sessions.service.js';

@Controller('admin/sessions')
export class SessionsController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(StationsQuery) private readonly stations: StationsQuery,
  ) {}

  @Get()
  @RequirePermission('sessions:read')
  list(@CurrentPrincipal() principal: Principal, @Query() query: unknown) {
    return this.sessions.list(principal, parseInput(sessionListQuerySchema, query));
  }

  /**
   * Sessão de teste sem cobrança (TEST_NO_PAYMENT). Só fora de produção e só
   * para o administrador da plataforma.
   */
  @Post('test')
  @RequirePermission('sessions:test')
  async createTest(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const input = parseInput(testSessionSchema, body);
    const idempotencyKey = parseInput(idempotencyKeySchema, key);
    const { station, merchantId } = await this.stations.merchantOf(input.stationId);
    assertCan(principal, 'sessions:test', merchantId, 'stations:read');
    const result = await this.sessions.createTestSession(
      {
        ocppIdentity: station.ocppIdentity,
        connectorId: input.connectorId,
        requestedByUserId: principal.userId,
      },
      idempotencyKey,
    );
    reply.status(result.created ? 201 : 200);
    return this.sessions.details(result.session.id);
  }

  @Get(':id')
  @RequirePermission('sessions:read')
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    assertCan(principal, 'sessions:read', await this.sessions.merchantOf(id));
    return this.sessions.details(id);
  }

  @Post(':id/stop')
  @RequirePermission('sessions:stop')
  @HttpCode(202)
  async stop(
    @CurrentPrincipal() principal: Principal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    assertCan(principal, 'sessions:stop', await this.sessions.merchantOf(id), 'sessions:read');
    await this.sessions.requestStop(id);
    return this.sessions.details(id);
  }
}
