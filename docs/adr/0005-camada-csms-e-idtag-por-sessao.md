# ADR 0005: Camada de integração CsmsPort e idTag de uso único por sessão

- Status: aceita
- Data: 2026-12-08

## Contexto

O app nunca fala OCPP, e uma recarga só conta como iniciada quando o carregador confirma. O backend precisa de um jeito de comandar o CSMS e de reconhecer, nos eventos, qual sessão cada transação OCPP representa.

## Decisão

1. **`CsmsPort`** (`apps/api/src/csms/csms.port.ts`) é a única interface do backend com o CSMS: cadastrar carregador, garantir assinatura de eventos, criar e bloquear idTag, pedir início e fim, consultar transações. O `CitrineOsAdapter` a implementa só com as interfaces públicas do CitrineOS v2.1.0 (REST de comandos e assinaturas, GraphQL do Hasura para cadastro e consulta). Um adaptador SteVe pode ser escrito depois sem mudar o resto do backend.
2. **O envio de comando não muda a sessão para CHARGING.** `requestStart` devolve `SENT` ou `NOT_SENT`, que só dizem se o CSMS despachou o comando. A sessão vai para `STARTING` com prazo e só chega a `CHARGING` com o `StartTransaction` aceito vindo do carregador.
3. **idTag de uso único por sessão.** Antes do comando, o backend cria no CitrineOS um idTag `RD` + 18 caracteres aleatórios (cabe no CiString20 do 1.6, cerca de 90 bits), aceito e com `concurrentTransaction=false`. O `StartTransaction` traz esse idTag, o que liga a transação OCPP à sessão sem ambiguidade. Quando a sessão termina (ou falha), o idTag é bloqueado no CitrineOS: uma partida tardia com ele recebe `Blocked` e o carregador encerra.
4. **Transações são identificadas por carregador + transactionId.** Verificado no CitrineOS v2.1.0: no OCPP 1.6 a numeração de `transactionId` é por carregador (dois carregadores têm a transação "1"). O backend tem índice único em `(station_id, csms_transaction_id)` e toda consulta ao CSMS filtra pelo carregador.

## Limitações conhecidas

- O CitrineOS só aceita o token de desenvolvimento (`/dev/token`) no modo `localDev`. A autenticação de produção do CitrineOS (OIDC) ainda não está configurada; a API recusa subir em produção nesse modo.
- A senha do carregador é gravada com `setOnCharger: true` (registra a senha que o carregador já usa). Trocar a senha remotamente só existe para OCPP 2.x no CitrineOS.
