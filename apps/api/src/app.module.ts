import { Module, type DynamicModule, type Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditService } from './audit/audit.service.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AUTH, createAuth } from './auth/better-auth.js';
import { MeController } from './auth/me.controller.js';
import { PrincipalService } from './auth/principal.service.js';
import { APP_CONFIG, type AppConfig } from './config/env.js';
import { CitrineOsAdapter } from './csms/citrineos/citrineos.adapter.js';
import { CSMS_PORT } from './csms/csms.port.js';
import { InboxService } from './csms/inbox.service.js';
import { CsmsWebhookController } from './csms/webhook.controller.js';
import { DATABASE, type Database } from './db/database.js';
import { DatabaseModule } from './db/database.module.js';
import { HealthController } from './health/health.controller.js';
import { MerchantsController } from './merchants/merchants.controller.js';
import { MerchantsService } from './merchants/merchants.service.js';
import { LiveGateway } from './monitoring/live-gateway.js';
import { PublicController } from './public/public.controller.js';
import { ReconciliationService } from './reconciliation/reconciliation.service.js';
import { SessionEffectsService } from './sessions/session-effects.service.js';
import { SessionLifecycleService } from './sessions/session-lifecycle.service.js';
import { SessionsController } from './sessions/sessions.controller.js';
import { SessionsService } from './sessions/sessions.service.js';
import { StationsController } from './stations/stations.controller.js';
import { StationsQuery } from './stations/stations.query.js';
import { StationsService } from './stations/stations.service.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';

export interface AppModuleOptions {
  /** Liga reconciliação e WebSocket. Desligado em comandos de linha (CLI). */
  workers: boolean;
}

@Module({})
export class AppModule {
  static forRoot(config: AppConfig, options: AppModuleOptions = { workers: true }): DynamicModule {
    const configModule: DynamicModule = {
      module: class ConfigModule {},
      global: true,
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
    const workers: Provider[] = options.workers ? [ReconciliationService, LiveGateway] : [];
    return {
      module: AppModule,
      imports: [configModule, DatabaseModule],
      controllers: [
        HealthController,
        CsmsWebhookController,
        MeController,
        UsersController,
        MerchantsController,
        StationsController,
        SessionsController,
        PublicController,
      ],
      providers: [
        {
          provide: AUTH,
          inject: [APP_CONFIG, DATABASE],
          useFactory: (c: AppConfig, db: Database) => createAuth(c, db),
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        PrincipalService,
        AuditService,
        { provide: CSMS_PORT, useClass: CitrineOsAdapter },
        SessionLifecycleService,
        SessionEffectsService,
        InboxService,
        StationsService,
        StationsQuery,
        SessionsService,
        UsersService,
        MerchantsService,
        ...workers,
      ],
      exports: [UsersService],
    };
  }
}
