# recargaDupla

Plataforma de recarga de veículos elétricos: app nativo do motorista (React Native + Expo), backend comercial (Node.js + TypeScript), CSMS CitrineOS para a comunicação OCPP, pagamentos via Pix e painéis do estabelecimento e da plataforma.

O planejamento completo está no [documento de arquitetura](https://claude.ai/artifact/QLTNhHAq7RMiUhNWzRHjGd). O andamento por etapa fica em [`docs/progresso.md`](docs/progresso.md).

## Estado atual: etapa 2

O backend comanda recargas no CitrineOS e acompanha cada sessão até o fim. O painel administrativo já tem login com MFA, perfis com isolamento por estabelecimento, cadastro de estabelecimentos, unidades e carregadores (com QR Code) e monitoramento ao vivo, validado com o carregador OCPP 1.6J simulado. Ainda não há app nem pagamentos: as sessões de teste usam o modo `TEST_NO_PAYMENT` (sem cobrança, proibido em produção).

```text
apps/api                Backend NestJS: login, perfis, cadastros, integração CSMS, sessões
apps/admin              Painel administrativo (React + Vite)
packages/contracts      Perfis, estados e regras de validação comuns ao painel e ao backend
  drizzle/              Migrações SQL do banco do backend
csms/                   CitrineOS v2.1.0 em Docker (versão fixada em csms/VERSION.md)
  config/               Servidores WebSocket OCPP (só Security Profile 1)
  scripts/              Cadastro do carregador por interfaces públicas do CitrineOS
infra/postgres          PostgreSQL do backend para desenvolvimento e CI
tools/charger-simulator Simulador OCPP 1.6J (desenvolvimento, CI e homologação)
tests/csms-e2e          Cenários de ponta a ponta contra o CitrineOS real
tests/api-e2e           Backend + CitrineOS + simulador de ponta a ponta
tests/admin-e2e         Painel no navegador (Playwright) com tudo de verdade
docs/adr                Decisões de arquitetura
```

## Pré-requisitos

- Node.js 24 LTS (`.nvmrc`) e pnpm 10 (`corepack enable`)
- Docker Desktop com WSL 2 no Windows. Recomendado rodar os comandos dentro do WSL.
- Portas livres: 8080 (API do CitrineOS), 8082 (OCPP), 8090 (GraphQL), 5433 (banco do backend), 3000 (API), 5173 (painel)

## Como rodar

```bash
pnpm install
cp .env.example .env            # defina CHARGER_PASSWORD, CSMS_WEBHOOK_SECRET e BETTER_AUTH_SECRET

pnpm csms:up                    # sobe CitrineOS, Hasura, PostgreSQL e RabbitMQ
pnpm csms:provision             # cadastra CHARGER-001, conector 1 e senha
pnpm test:csms                  # roda os cenários OCPP 1.6J de ponta a ponta

pnpm sim:charger                # deixa o CHARGER-001 simulado conectado
pnpm csms:down                  # para o CSMS (pnpm csms:reset apaga os dados)
```

Backend (com o CSMS no ar):

```bash
pnpm db:up                      # PostgreSQL do backend na porta 5433
pnpm build && pnpm db:migrate   # compila e aplica as migrações
pnpm api:start                  # API em http://localhost:3000
pnpm test:api                   # cenários de ponta a ponta (E2E_SESSIONS=100 por padrão)
```

Painel (com a API no ar):

```bash
pnpm admin:create --email voce@empresa.com.br --name "Seu Nome"   # mostra a senha temporária uma vez
pnpm admin:dev                  # painel em http://localhost:5173
```

No primeiro acesso o painel pede a troca da senha e a ativação da verificação em duas etapas (Google Authenticator, Microsoft Authenticator ou similar). Depois: Estabelecimentos > novo estabelecimento e unidade; Carregadores > cadastrar `CHARGER-001` (guarde a senha OCPP gerada e use-a no `CHARGER_PASSWORD` do simulador); Monitoramento > iniciar sessão de teste.

Testes do painel no navegador (CSMS e banco no ar, `pnpm build` feito, banco do backend sem o `CHARGER-001`):

```bash
pnpm --filter @recargadupla/admin-e2e exec playwright install chromium   # uma vez
pnpm test:admin                 # capturas de tela em tests/admin-e2e/screenshots
```

Principais rotas da API (todas exigem sessão, exceto as públicas):

- `/api/auth/*` login, saída e MFA (Better Auth); `GET /me` usuário, perfis e permissões; `POST /me/password` troca de senha
- `/admin/merchants`, `/admin/merchants/:id/sites` estabelecimentos e unidades
- `/admin/stations` carregadores (cadastro no CitrineOS), `/admin/stations/:id/connectors/:n/qr.svg` QR Code
- `/admin/sessions` sessões; `POST /admin/sessions/test` sessão sem cobrança (exige `Idempotency-Key`); `POST /admin/sessions/:id/stop`
- `/admin/users` usuários e perfis
- `GET /public/connectors/:código` dados públicos do conector (QR Code)
- `WS /ws` avisos ao vivo para os painéis

Swagger do CitrineOS: <http://localhost:8080/docs>. Console GraphQL: <http://localhost:8090> (segredo em `HASURA_ADMIN_SECRET`).

## Qualidade

```bash
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test
```

O CI roda isso, os cenários do CitrineOS, os do backend e o teste do painel no navegador em cada pull request.

## Regras do projeto

Estão em [`CLAUDE.md`](CLAUDE.md) e valem para qualquer pessoa ou agente que trabalhe aqui.
