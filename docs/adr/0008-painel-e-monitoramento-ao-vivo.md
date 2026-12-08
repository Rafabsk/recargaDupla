# ADR 0008: Painel administrativo e monitoramento ao vivo

- Status: aceita
- Data: 2026-12-08

## Contexto

O critério de saída da etapa 2 é o administrador cadastrar o `CHARGER-001` e acompanhar a recarga simulada ao vivo. A API pode rodar em mais de uma instância, e os eventos do carregador chegam a qualquer uma delas.

## Decisão

### Painel (`apps/admin`)

- React 19 + Vite 8 + React Router 8 + TanStack Query 5, TypeScript estrito. Sem biblioteca de componentes: CSS próprio, pequeno, com estados de foco visíveis e campos com rótulo e mensagem de erro ligados por `aria-describedby`.
- O painel nunca vê token: usa o cookie `HttpOnly` da sessão (`credentials: include`). Em desenvolvimento e nos testes, o Vite repassa `/api`, `/admin`, `/me`, `/public` e `/ws` para a API (mesma origem). Em produção o painel será servido como estático (S3 + CloudFront, no plano) e chamará a API em `VITE_API_URL`, num subdomínio do mesmo site (cookie `SameSite=Lax` continua valendo); a origem do painel precisa estar em `PANEL_ORIGINS`.
- Textos em português do Brasil. Menus e botões aparecem conforme as permissões do usuário, mas quem decide é sempre o backend.

### Eventos ao vivo: `pg_notify` + WebSocket

- Toda mudança de carregador, conector ou sessão chama `pg_notify('rd_events', …)` dentro da mesma transação que grava a mudança: o aviso só sai se a transação for confirmada, e chega a todas as instâncias.
- Cada instância mantém uma conexão `LISTEN` e um servidor WebSocket em `/ws` (biblioteca `ws`). Na conexão: origem conferida contra `PANEL_ORIGINS` (proteção contra uso do cookie por outro site), sessão validada pelo cookie, configuração inicial concluída e permissão `monitoring:read`. Cada evento só vai para quem pode ver aquele estabelecimento.
- O evento é só um aviso (tipo, carregador, estabelecimento, sessão). O painel relê pela API REST, que continua sendo a fonte da verdade e aplica o escopo de novo. Uma consulta de segurança a cada 30 s cobre uma queda do WebSocket.
- Ping a cada 25 s, nova validação da sessão a cada 60 s (sessão revogada fecha com código 4401) e aviso `resync` depois que a conexão `LISTEN` volta.
- Alternativas: Socket.IO ou Redis Pub/Sub. Redis já está no plano para filas, mas `pg_notify` dá a garantia transacional sem mais uma peça agora. Se o volume crescer (payload de `NOTIFY` é limitado a 8 KB e a fila é por banco), trocamos o transporte mantendo o mesmo contrato.

### Carregador sem comunicação

A reconciliação marca `SEM_COMUNICACAO` quando o carregador está conectado mas não manda nada há `STATION_STALE_SECONDS` (padrão 180 s), com registro na auditoria. Qualquer mensagem dele limpa a marca.

### QR Code

Cada conector recebe um código opaco de 10 caracteres (alfabeto sem caracteres ambíguos) que não revela identificador OCPP nem estabelecimento. A URL impressa é `PUBLIC_QR_BASE_URL/<código>`; o SVG usa correção de erro alta (H). `GET /public/connectors/:código` devolve só o que o motorista precisa (tipo, potência, disponibilidade, endereço) e some quando o estabelecimento é suspenso.

## Consequências

- O teste de ponta a ponta do painel (`tests/admin-e2e`, Playwright + Chromium) prova o critério de saída com CitrineOS, backend e simulador reais e exige que as mudanças apareçam em menos de 10 s, abaixo da consulta de segurança.
- O painel do estabelecimento usará a mesma base com o escopo do usuário.
