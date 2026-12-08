import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Carrega o .env da raiz do repositório, se existir.
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const apiPort = process.env.E2E_API_PORT ?? '3100';
const panelUrl = process.env.E2E_PANEL_ORIGIN ?? 'http://localhost:5173';

export default defineConfig({
  testDir: 'src',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  outputDir: 'test-results',
  use: {
    baseURL: panelUrl,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    launchOptions: process.env.PW_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PW_CHROMIUM_EXECUTABLE }
      : {},
  },
  // Painel compilado, servido pelo Vite com o proxy para a API dos testes.
  webServer: {
    command: 'pnpm --filter @recargadupla/admin preview',
    url: panelUrl,
    reuseExistingServer: false,
    env: { API_PROXY_TARGET: `http://127.0.0.1:${apiPort}` },
    timeout: 60_000,
  },
});
