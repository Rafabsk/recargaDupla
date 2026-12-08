# ADR 0001: CitrineOS como CSMS

- Status: aceita
- Data: 2026-12-08

## Contexto

O recargaDupla precisa falar OCPP com carregadores físicos, começando por OCPP 1.6J (o PoC anterior usava 1.6J com o identificador `CHARGER-001`). O requisito do projeto é não implementar o protocolo por conta própria e usar um CSMS de código aberto, com o SteVe como alternativa.

## Decisão

Usar o CitrineOS `v2.1.0` como serviço independente em Docker, com a imagem oficial fixada por tag e digest (`csms/VERSION.md`). O núcleo não é modificado. O backend comercial fala com ele só pelas interfaces públicas:

| Necessidade                                           | Interface do CitrineOS                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| Comandos ao carregador (start, stop, disponibilidade) | REST `POST /ocpp/1.6/...` e `/ocpp/2.0.1/...` (Swagger em `/docs`) |
| Eventos do carregador (status, transações, medições)  | OCPPRouter subscriptions (ADR 0002)                                |
| Cadastro de carregadores, conectores e idTags         | GraphQL (Hasura) sobre o banco do CitrineOS                        |
| Senha do Security Profile 1                           | REST `POST /commands/setStationPassword`                           |
| Consulta de transações                                | GraphQL `Transactions` e REST `GET /commands/transaction`          |

O CitrineOS tem banco próprio (`citrine`, PostgreSQL com PostGIS). O backend do recargaDupla nunca escreve nele diretamente.

## Fatos verificados na v2.1.0 (testes em `tests/csms-e2e`)

- OCPP 1.6J funciona com Security Profile 1: senha errada e identificador não cadastrado são recusados no handshake.
- Com `allowUnknownChargingStations: false`, o carregador, seus EVSEs e conectores precisam estar cadastrados antes; sem o conector, o `StatusNotification` é recusado.
- Não há endpoint REST para criar carregador; o cadastro oficial (usado pela UI do operador) é pela API GraphQL.
- A resposta HTTP de `remoteStartTransaction` confirma só o envio do comando. A recarga só começa quando chega o `StartTransaction` do carregador.
- O CitrineOS recusa no `StartTransaction` um idTag que não esteja cadastrado em `Authorizations` (o carregador encerra com `DeAuthorized`).
- `auth.mode` padrão é `localDev`, que emite tokens em `POST /dev/token`. Em produção será `jwt` com o provedor de identidade da plataforma.

## Consequências

- Precisamos do Hasura no stack (já faz parte do stack oficial do CitrineOS).
- Cada sessão paga vai gerar um idTag próprio no CitrineOS antes do comando de início (ADR 0003, etapa 1).
- Trocar de CSMS (por exemplo, SteVe) exige um novo adaptador atrás da `CsmsPort`, sem mudar regras de negócio.
- A imagem `ghcr.io` precisa estar acessível no ambiente de execução; quando não estiver, construir localmente a partir da mesma tag e apontar `CITRINEOS_IMAGE`.
