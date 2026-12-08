# recargaDupla

Plataforma de recarga de veículos elétricos: app nativo do motorista (React Native + Expo), backend comercial (Node.js + TypeScript), CSMS CitrineOS para a comunicação OCPP, pagamentos via Pix e painéis do estabelecimento e da plataforma.

O planejamento completo está no [documento de arquitetura](https://claude.ai/artifact/QLTNhHAq7RMiUhNWzRHjGd). O andamento por etapa fica em [`docs/progresso.md`](docs/progresso.md).

## Estado atual: etapa 0

Esta etapa prepara o repositório e valida o CitrineOS com um carregador OCPP 1.6J simulado (`CHARGER-001`). Ainda não há app, backend nem pagamentos.

```text
csms/                   CitrineOS v2.1.0 em Docker (versão fixada em csms/VERSION.md)
  config/               Servidores WebSocket OCPP (só Security Profile 1)
  scripts/              Cadastro do carregador por interfaces públicas do CitrineOS
tools/charger-simulator Simulador OCPP 1.6J (desenvolvimento, CI e homologação)
tests/csms-e2e          Cenários de ponta a ponta contra o CitrineOS real
docs/adr                Decisões de arquitetura
```

## Pré-requisitos

- Node.js 24 LTS (`.nvmrc`) e pnpm 10 (`corepack enable`)
- Docker Desktop com WSL 2 no Windows. Recomendado rodar os comandos dentro do WSL.
- Portas livres: 8080 (API do CitrineOS), 8082 (OCPP), 8090 (GraphQL)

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

Swagger do CitrineOS: <http://localhost:8080/docs>. Console GraphQL: <http://localhost:8090> (segredo em `HASURA_ADMIN_SECRET`).

## Qualidade

```bash
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test
```

O CI roda isso e os cenários do CitrineOS em cada pull request.

## Regras do projeto

Estão em [`CLAUDE.md`](CLAUDE.md) e valem para qualquer pessoa ou agente que trabalhe aqui.
