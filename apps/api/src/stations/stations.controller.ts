import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { InternalAuthGuard } from '../common/internal-auth.guard.js';
import { parseInput } from '../common/validation.js';
import { StationsService } from './stations.service.js';

export const OCPP_IDENTITY = z
  .string()
  .regex(
    /^[A-Za-z0-9_.:-]{1,48}$/,
    'identificador OCPP deve ter 1 a 48 caracteres: letras, números, _ . : -',
  );

const registerBody = z.object({
  ocppIdentity: OCPP_IDENTITY,
  connectorCount: z.number().int().min(1).max(8).default(1),
  password: z
    .string()
    .regex(
      /^[a-zA-Z0-9*\-_=:+|@.]{16,40}$/,
      'senha deve ter 16 a 40 caracteres: a-z A-Z 0-9 * - _ = : + | @ .',
    )
    .optional(),
});

@Controller('internal/charging-stations')
@UseGuards(InternalAuthGuard)
export class StationsController {
  constructor(@Inject(StationsService) private readonly stations: StationsService) {}

  @Post()
  async register(@Body() body: unknown) {
    const input = parseInput(registerBody, body);
    const result = await this.stations.register(input);
    const station = await this.stations.describe(result.station.ocppIdentity);
    return {
      station,
      // Exibida uma única vez; o backend não guarda a senha.
      ...(result.generatedPassword ? { password: result.generatedPassword } : {}),
      subscriptionCreated: result.subscriptionCreated,
    };
  }

  @Get(':ocppIdentity')
  async get(@Param('ocppIdentity') ocppIdentity: string) {
    const station = await this.stations.describe(parseInput(OCPP_IDENTITY, ocppIdentity));
    if (!station) throw new NotFoundException('Carregador não encontrado');
    return station;
  }
}
