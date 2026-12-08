# ADR 0004: Backend em NestJS 12 + Fastify, Drizzle e PostgreSQL próprio

- Status: aceita
- Data: 2026-12-08

## Contexto

A etapa 1 cria o backend comercial que fala com o CitrineOS. O documento de arquitetura escolheu um monólito modular em Node.js + TypeScript com PostgreSQL. Faltava fixar framework, acesso a dados e configuração.

## Decisão

- **NestJS 12 sobre Fastify.** A versão 12 é ESM nativa, o que combina com o restante do monorepo. O sistema de módulos e injeção de dependência dá a separação que o monólito modular precisa (CSMS, sessões, carregadores, depois pagamentos e vouchers) sem microserviços. Fastify tem melhor desempenho que Express e validação de corpo nativa.
- **Injeção sempre com `@Inject(TOKEN)` explícito.** Assim o projeto não depende de `emitDecoratorMetadata`, que conflita com `verbatimModuleSyntax` e com o esbuild usado pelo Vitest.
- **Drizzle ORM 0.45 com `pg`.** O esquema fica em TypeScript (`apps/api/src/db/schema.ts`) e as migrações são SQL versionado (`apps/api/drizzle/`), legível em revisão. Consultas são SQL tipado, sem mágica de ORM, o que importa para os travamentos (`FOR UPDATE`, locks consultivos) da máquina de estados.
- **Configuração validada com Zod na partida.** Variável ausente ou inválida derruba o processo com código 78 e a lista de problemas em português. Em `APP_ENV=production` a partida falha se `TEST_NO_PAYMENT_ENABLED=true` ou se o CitrineOS estiver no modo de token de desenvolvimento.
- **Banco do backend separado do banco do CitrineOS.** Cada um tem seu ciclo de migração. Em desenvolvimento e CI: `infra/postgres/docker-compose.yml` (PostgreSQL 17, porta 5433). Em produção: Amazon RDS for PostgreSQL 17.
- **Auditoria e histórico imutáveis no banco.** Gatilhos recusam `UPDATE`, `DELETE` e `TRUNCATE` em `audit_log` e `UPDATE`/`DELETE` em `session_transitions`.

## Alternativas consideradas

- Fastify puro: menos estrutura para um monólito que vai crescer bastante; teríamos de reinventar módulos e DI.
- Prisma: gera cliente próprio e esconde o SQL; o controle fino de locks e índices parciais é mais trabalhoso.
- Um só PostgreSQL para backend e CitrineOS: acopla migrações e backups e fere a regra de não mexer no núcleo do CSMS.

## Consequências

- Migrações rodam como passo próprio (`pnpm db:migrate`) antes de subir novas instâncias.
- Versões fixadas: `@nestjs/*` 12.6.3, `fastify` 5.12.8, `drizzle-orm` 0.45.4, `pg` 8.23.1, `zod` 4.6.7.
