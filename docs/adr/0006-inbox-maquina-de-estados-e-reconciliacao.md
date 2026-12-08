# ADR 0006: Inbox de eventos, máquina de estados da sessão e reconciliação

- Status: aceita
- Data: 2026-12-08

## Contexto

Os webhooks do CitrineOS não têm retentativa, ordem garantida nem assinatura (ADR 0002). A sessão de recarga é a base da cobrança, então nenhum evento pode ser aplicado duas vezes nem perdido sem que o backend perceba.

## Decisão

### Inbox (`csms_inbox`)

- Todo corpo recebido é validado (Zod), normalizado e gravado antes de qualquer efeito. A chave única é carregador + origem + tipo de quadro + id da mensagem OCPP-J; entregas repetidas viram `duplicate: true` e não são reprocessadas.
- O processamento roda numa transação com a linha travada (`FOR UPDATE SKIP LOCKED`) e com lock consultivo por carregador, o mesmo usado pela API e pela reconciliação. Assim os eventos de um carregador nunca são aplicados em paralelo.
- Respostas são casadas com o pedido pelo id da mensagem: o `transactionId` vem na resposta do CSMS ao `StartTransaction`, e o idTag vem no pedido do carregador. Se uma parte ainda não chegou, a linha fica `PENDING` e é tentada de novo com espera crescente; ao chegar a outra parte, as pendentes do carregador são reprocessadas na hora. Depois de `INBOX_MAX_ATTEMPTS` a linha vira `IGNORED` (sem correspondência) ou `FAILED` (erro), sempre com registro na auditoria.

### Máquina de estados (`apps/api/src/sessions/state-machine.ts`)

`AWAITING_PAYMENT → AUTHORIZED → STARTING → CHARGING → STOPPING → SETTLING → COMPLETED`, com as saídas `PAYMENT_EXPIRED`, `CANCELLED`, `START_FAILED` e `DISPUTED`. O estado `PAID` do plano virou `AUTHORIZED` com a coluna `authorization_source` (`PIX` ou `TEST_NO_PAYMENT`), para que uma sessão de teste nunca pareça paga.

- Só `STARTING → CHARGING` pelo `StartTransaction` aceito.
- `CHARGING → SETTLING` direto quando o carregador encerra sozinho (cabo desconectado).
- Leitura de energia negativa ou ausente vai para `DISPUTED`.
- `TEST_NO_PAYMENT` vai de `SETTLING` para `COMPLETED` sem cobrança. Sessões Pix ficarão em `SETTLING` até o acerto financeiro (etapa 3).
- Toda transição grava `session_transitions` e `audit_log` na mesma transação do banco. Um índice único parcial impede duas sessões ativas no mesmo conector.

### Reconciliação (`apps/api/src/reconciliation`)

A cada `RECONCILIATION_INTERVAL_SECONDS`, uma única instância (lock consultivo de sessão no PostgreSQL):

1. reprocessa as linhas `PENDING` vencidas do inbox;
2. cancela sessões presas em `AUTHORIZED` (início nunca disparado);
3. para `STARTING` com prazo vencido, consulta o CSMS pelo idTag: se houver transação, aplica os dados dela; se não, `START_FAILED` com `TEMPO_ESGOTADO`;
4. para sessões com transação aberta, consulta o CSMS: se já terminou, fecha com os dados do CSMS (cobre o backend fora do ar); se segue ativa e a parada foi pedida, reenvia a parada; partidas tardias são encerradas;
5. bloqueia idTags de sessões encerradas que ainda não foram bloqueados;
6. verifica e recria a assinatura de eventos de cada carregador.

### Por que lock no PostgreSQL e não BullMQ agora

Um único laço periódico não justifica subir Redis nesta etapa. O lock consultivo garante uma execução por vez mesmo com várias instâncias. Redis + BullMQ entram quando houver filas de verdade (webhooks de pagamento, notificações), como previsto no plano.

## Consequências

- Validado de ponta a ponta com o CitrineOS real e o simulador: 12 cenários, incluindo backend fora do ar durante o fim da recarga, eventos fora de ordem e 100 sessões seguidas sem estado inconsistente nem evento falho.
- A reconciliação consulta o CSMS uma vez por sessão aberta a cada ciclo. Com muitos carregadores, consultar em lote ou espaçar o ciclo.
