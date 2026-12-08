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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { InternalAuthGuard } from '../common/internal-auth.guard.js';
import { parseInput } from '../common/validation.js';
import { OCPP_IDENTITY } from '../stations/stations.controller.js';
import { SessionsService } from './sessions.service.js';

const createBody = z.object({
  mode: z.literal('TEST_NO_PAYMENT', { error: 'mode deve ser TEST_NO_PAYMENT nesta fase' }),
  ocppIdentity: OCPP_IDENTITY,
  connectorId: z.number().int().min(1).max(8),
});

const idempotencyKey = z
  .string({ error: 'cabeçalho Idempotency-Key é obrigatório' })
  .regex(
    /^[A-Za-z0-9_\-:.]{8,128}$/,
    'Idempotency-Key deve ter 8 a 128 caracteres: letras, números, _ - : .',
  );

@Controller('internal/sessions')
@UseGuards(InternalAuthGuard)
export class SessionsController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService) {}

  @Post()
  async create(
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const input = parseInput(createBody, body);
    const result = await this.sessions.createTestSession(
      { ocppIdentity: input.ocppIdentity, connectorId: input.connectorId },
      parseInput(idempotencyKey, key),
    );
    reply.status(result.created ? 201 : 200);
    return this.sessions.details(result.session.id);
  }

  @Get(':id')
  async get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.sessions.details(id);
  }

  @Post(':id/stop')
  @HttpCode(202)
  async stop(@Param('id', new ParseUUIDPipe()) id: string) {
    await this.sessions.requestStop(id);
    return this.sessions.details(id);
  }
}
