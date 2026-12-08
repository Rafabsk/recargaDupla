import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Carrega o .env da raiz do repositório, se existir (CHARGER_PASSWORD etc.).
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  test: {
    include: ['src/**/*.e2e.test.ts'],
    testTimeout: 90_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
