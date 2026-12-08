# recargaDupla

Plataforma de recarga de veículos elétricos: app nativo do motorista (React Native + Expo), backend comercial (Node.js + TypeScript), CSMS CitrineOS para a comunicação OCPP, pagamentos via Pix e painéis do estabelecimento e da plataforma.

O planejamento completo está no [documento de arquitetura](https://claude.ai/artifact/QLTNhHAq7RMiUhNWzRHjGd). O andamento por etapa fica em [`docs/progresso.md`](docs/progresso.md).

## Estado atual: etapa 1

O backend já comanda recargas no CitrineOS e acompanha cada sessão até o fim, validado com o carregador OCPP 1.6J simulado. Ainda não há app, autenticação de usuários nem pagamentos: as sessões de teste usam o modo `TEST_NO_PAYMENT` (sem cobrança, proibido em produção).

```text
apps/api                Backend NestJS: integração CSMS, sessões, reconciliação
  drizzle/              Migrações SQL do banco do backend
csms/                   CitrineOS v2.1.0 em Docker (versão fixada em csms/VERSION.md)
  config/               Servidores WebSocket OCPP (só Security Profile 1)
  scripts/              Cadastro do carregador por interfaces públicas do CitrineOS
infra/postgres          PostgreSQL do backend para desenvolvimento e CI
tools/charger-simulator Simulador OCPP 1.6J (desenvolvimento, CI e homologação)
tests/csms-e2e          Cenários de ponta a ponta contra o CitrineOS real
tests/api-e2e           Backend + CitrineOS + simulador de ponta a ponta
docs/adr                Decisões de arquitetura
```

## Pré-requisitos

- Node.js 24 LTS (`.nvmrc`) e pnpm 10 (`corepack enable`)
- Docker Desktop com WSL 2 no Windows. Recomendado rodar os comandos dentro do WSL.
- Portas livres: 8080 (API do CitrineOS), 8082 (OCPP), 8090 (GraphQL), 5433 (banco do backend), 3000 (API)

## Como rodar

```bash
pnpm install
cp .env.example .env            # defina CHARGER_PASSWORD (16 a 40 caracteres)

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

Rotas internas (cabeçalho `Authorization: Bearer $INTERNAL_API_TOKEN`), provisórias até a etapa 2:

- `POST /internal/charging-stations` cadastra um carregador 1.6J no CSMS e no backend
- `POST /internal/sessions` cria e inicia uma sessão `TEST_NO_PAYMENT` (exige `Idempotency-Key`)
- `GET /internal/sessions/:id` mostra a sessão, as transições e as medições
- `POST /internal/sessions/:id/stop` pede o fim da recarga

Swagger do CitrineOS: <http://localhost:8080/docs>. Console GraphQL: <http://localhost:8090> (segredo em `HASURA_ADMIN_SECRET`).

## Qualidade

```bash
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test
```

O CI roda isso, os cenários do CitrineOS e os do backend em cada pull request.

## Regras do projeto

Estão em [`CLAUDE.md`](CLAUDE.md) e valem para qualquer pessoa ou agente que trabalhe aqui.
