import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { ConfigError, loadConfig, type AppConfig } from './config/env.js';
import { genRequestId, setupHttp } from './http/setup.js';

const LOG_LEVELS = ['error', 'warn', 'log', 'debug', 'verbose'] as const;

async function bootstrap(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(78); // EX_CONFIG
    }
    throw err;
  }

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(config),
    new FastifyAdapter({
      // Atrás do balanceador (ALB) em produção: TRUST_PROXY define quantos saltos confiar.
      trustProxy: (config.TRUST_PROXY_HOPS > 0
        ? config.TRUST_PROXY_HOPS
        : false) as unknown as boolean,
      bodyLimit: 1024 * 1024,
      genReqId: genRequestId,
    }),
    { logger: LOG_LEVELS.slice(0, LOG_LEVELS.indexOf(config.LOG_LEVEL) + 1) },
  );
  app.enableShutdownHooks();
  await setupHttp(app, config);
  await app.listen(config.PORT, config.HOST);

  const logger = new Logger('Bootstrap');
  logger.log(`API ouvindo em ${config.HOST}:${config.PORT} (APP_ENV=${config.APP_ENV})`);
  if (config.TEST_NO_PAYMENT_ENABLED) {
    logger.warn('Modo TEST_NO_PAYMENT ativo: sessões de teste sem cobrança. Proibido em produção.');
  }
}

void bootstrap();
