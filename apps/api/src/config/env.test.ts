import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './env.js';

const base = {
  APP_ENV: 'development',
  DATABASE_URL: 'postgres://u:p@localhost:5433/db',
  CITRINEOS_API_URL: 'http://localhost:8080',
  CITRINEOS_GRAPHQL_URL: 'http://localhost:8090/v1/graphql',
  HASURA_ADMIN_SECRET: 'segredo',
  CSMS_WEBHOOK_BASE_URL: 'http://host.docker.internal:3000',
  CSMS_WEBHOOK_SECRET: 'a'.repeat(32),
  BETTER_AUTH_SECRET: 'b'.repeat(32),
  PUBLIC_API_URL: 'http://localhost:3000',
  PANEL_ORIGINS: 'http://localhost:5173',
  PUBLIC_QR_BASE_URL: 'http://localhost:5173/c',
};

function issues(env: Record<string, string>): string[] {
  try {
    loadConfig(env);
    return [];
  } catch (err) {
    if (err instanceof ConfigError) return err.issues;
    throw err;
  }
}

describe('loadConfig', () => {
  it('aplica os padrões e mantém o modo sem cobrança desligado', () => {
    const config = loadConfig(base);
    expect(config.PORT).toBe(3000);
    expect(config.TEST_NO_PAYMENT_ENABLED).toBe(false);
    expect(config.SESSION_START_TIMEOUT_SECONDS).toBe(120);
  });

  it('aceita TEST_NO_PAYMENT fora de produção', () => {
    for (const APP_ENV of ['development', 'test', 'staging']) {
      expect(
        loadConfig({ ...base, APP_ENV, TEST_NO_PAYMENT_ENABLED: 'true' }).TEST_NO_PAYMENT_ENABLED,
      ).toBe(true);
    }
  });

  it('recusa TEST_NO_PAYMENT em produção', () => {
    const found = issues({ ...base, APP_ENV: 'production', TEST_NO_PAYMENT_ENABLED: 'true' });
    expect(found.some((i) => i.startsWith('TEST_NO_PAYMENT_ENABLED'))).toBe(true);
  });

  it('recusa o token de desenvolvimento do CitrineOS em produção', () => {
    const found = issues({ ...base, APP_ENV: 'production' });
    expect(found.some((i) => i.startsWith('CITRINEOS_AUTH_MODE'))).toBe(true);
  });

  it('exige segredos longos e APP_ENV conhecido', () => {
    const found = issues({
      ...base,
      APP_ENV: 'prod',
      CSMS_WEBHOOK_SECRET: 'curto',
      BETTER_AUTH_SECRET: '',
    });
    expect(found.some((i) => i.startsWith('APP_ENV'))).toBe(true);
    expect(found.some((i) => i.startsWith('CSMS_WEBHOOK_SECRET'))).toBe(true);
    expect(found.some((i) => i.startsWith('BETTER_AUTH_SECRET'))).toBe(true);
  });

  it('separa as origens dos painéis', () => {
    const config = loadConfig({ ...base, PANEL_ORIGINS: 'http://a.test, http://b.test' });
    expect(config.PANEL_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('exige https nas URLs públicas em produção', () => {
    const found = issues({ ...base, APP_ENV: 'production', CITRINEOS_AUTH_MODE: 'localDev' });
    expect(found.some((i) => i.includes('https'))).toBe(true);
  });

  it('recusa valores booleanos ambíguos', () => {
    expect(issues({ ...base, TEST_NO_PAYMENT_ENABLED: 'sim' }).length).toBeGreaterThan(0);
  });
});
