// Aplica as migrações do Drizzle. Em produção roda como passo de release,
// antes de subir as instâncias novas da API.
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase, createPool } from './database.js';

export async function runMigrations(databaseUrl: string): Promise<void> {
  const pool = createPool(databaseUrl, 1);
  try {
    const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
    await migrate(createDatabase(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL não definido');
    process.exit(1);
  }
  runMigrations(url)
    .then(() => console.log('Migrações aplicadas.'))
    .catch((err: unknown) => {
      console.error('Falha ao aplicar migrações:', err);
      process.exit(1);
    });
}
