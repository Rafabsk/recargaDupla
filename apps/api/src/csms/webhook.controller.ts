// Recebe os eventos do OCPPRouter do CitrineOS. O segredo no caminho é a
// autenticação (o CitrineOS não assina as entregas); a rota deve ficar
// acessível só pela rede privada entre CSMS e backend. Ver docs/adr/0002.
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { safeEqual } from '../common/safe-equal.js';
import { Public } from '../auth/decorators.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { InboxService } from './inbox.service.js';
import { InvalidWebhookEvent, normalizeWebhookEvent } from './webhook-event.js';

@Controller('csms/webhook')
@Public()
export class CsmsWebhookController {
  private readonly logger = new Logger('CsmsWebhook');

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(InboxService) private readonly inbox: InboxService,
  ) {}

  @Post(':secret')
  @HttpCode(200)
  async receive(
    @Param('secret') secret: string,
    @Body() body: unknown,
  ): Promise<{ ok: true; duplicate: boolean }> {
    if (!safeEqual(secret, this.config.CSMS_WEBHOOK_SECRET)) throw new NotFoundException();
    const receivedAt = new Date();
    let event;
    try {
      event = normalizeWebhookEvent(body, receivedAt);
    } catch (err) {
      if (err instanceof InvalidWebhookEvent) {
        this.logger.warn(`Evento do CSMS recusado: ${err.message}`);
        throw new BadRequestException(err.message);
      }
      throw err;
    }
    const id = await this.inbox.ingest(event, receivedAt);
    if (id !== null) {
      // O evento já está gravado; o processamento segue fora da requisição.
      void this.inbox.process(id);
    }
    return { ok: true, duplicate: id === null };
  }
}
