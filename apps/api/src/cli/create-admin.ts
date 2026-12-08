// Cria o primeiro administrador da plataforma (ou outro, por linha de comando).
//
//   node dist/cli/create-admin.js --email admin@empresa.com.br --name "Nome"
//
// Mostra uma senha temporária uma única vez. No primeiro acesso ao painel a
// pessoa troca a senha e cadastra o MFA.
import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { z } from 'zod';
import { AppModule } from '../app.module.js';
import { loadConfig } from '../config/env.js';
import { UsersService } from '../users/users.service.js';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, name: { type: 'string' } },
  });
  const input = z
    .object({ email: z.email('e-mail inválido'), name: z.string().trim().min(2, 'informe o nome') })
    .safeParse(values);
  if (!input.success) {
    console.error(
      `Uso: create-admin --email <e-mail> --name "<nome>"\n${input.error.issues.map((i) => i.message).join('\n')}`,
    );
    process.exit(64);
  }
  const app = await NestFactory.createApplicationContext(
    AppModule.forRoot(loadConfig(), { workers: false }),
    {
      logger: ['error', 'warn'],
    },
  );
  try {
    const users = app.get(UsersService);
    const { user, temporaryPassword } = await users.create({
      email: input.data.email,
      name: input.data.name,
      roles: [{ role: 'PLATFORM_ADMIN', merchantId: null }],
    });
    console.log(`Administrador criado: ${user.email}`);
    console.log(`Senha temporária (mostrada só agora): ${temporaryPassword}`);
    console.log('No primeiro acesso: trocar a senha e ativar a verificação em duas etapas.');
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
