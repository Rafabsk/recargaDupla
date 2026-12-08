import { Module, type DynamicModule } from '@nestjs/common';
import { AuditService } from './audit/audit.service.js';
import { APP_CONFIG, type AppConfig } from './config/env.js';
import { CitrineOsAdapter } from './csms/citrineos/citrineos.adapter.js';
import { CSMS_PORT } from './csms/csms.port.js';
import { InboxService } from './csms/inbox.service.js';
import { CsmsWebhookController } from './csms/webhook.controller.js';
import { DatabaseModule } from './db/database.module.js';
import { HealthController } from './health/health.controller.js';
import { ReconciliationService } from './reconciliation/reconciliation.service.js';
import { SessionEffectsService } from './sessions/session-effects.service.js';
import { SessionLifecycleService } from './sessions/session-lifecycle.service.js';
import { SessionsController } from './sessions/sessions.controller.js';
import { SessionsService } from './sessions/sessions.service.js';
import { StationsController } from './stations/stations.controller.js';
import { StationsService } from './stations/stations.service.js';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    const configModule: DynamicModule = {
      module: class ConfigModule {},
      global: true,
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
    return {
      module: AppModule,
      imports: [configModule, DatabaseModule],
      controllers: [
        HealthController,
        CsmsWebhookController,
        StationsController,
        SessionsController,
      ],
      providers: [
        AuditService,
        { provide: CSMS_PORT, useClass: CitrineOsAdapter },
        SessionLifecycleService,
        SessionEffectsService,
        InboxService,
        StationsService,
        SessionsService,
        ReconciliationService,
      ],
    };
  }
}
