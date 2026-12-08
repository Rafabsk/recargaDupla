# ADR 0002: Eventos do CSMS por webhook (OCPPRouter subscriptions)

- Status: aceita
- Data: 2026-12-08

## Contexto

O backend precisa saber, em tempo real, quando o carregador conecta, muda de status, inicia ou encerra uma transação e envia medições. O plano previa provar esse mecanismo na etapa 0, porque a documentação do CitrineOS sobre integração externa é escassa.

## O que foi verificado no código e nos testes (v2.1.0)

- `POST /ocpprouter/subscription?tenantId=1` cria uma assinatura por carregador (`ocppConnectionName`) com `url`, `onConnect`, `onClose`, `onMessage`, `sentMessage` e um `messageRegexFilter` opcional.
- Para cada evento, o CitrineOS faz `POST` na `url` com JSON:
  `{ ocppConnectionName, event: 'connected' | 'closed' | 'message', origin: 'cs' | 'csms', message, info }`.
  `message` é o frame OCPP-J bruto (string), e `info` traz `correlationId`, `timestamp`, `protocol`, `action` e `type`.
- Mensagens do carregador chegam com `origin: 'cs'`; comandos enviados pelo CSMS, com `origin: 'csms'`; as respostas do carregador a esses comandos chegam como frames tipo 3 com `origin: 'cs'`.
- A entrega é "dispare e esqueça": sem retentativa, sem fila e sem assinatura criptográfica. Falhas só aparecem no log do CitrineOS.
- As assinaturas ficam em memória por conexão e são recarregadas a cada 3 minutos e a cada nova conexão do carregador.

## Decisão

Usar as subscriptions como canal principal de eventos, com estas proteções no backend:

1. URL com segredo no caminho e só na rede privada (o CitrineOS não assina o webhook).
2. Inbox: todo evento é gravado antes de ser processado, com chave única por `correlationId` + direção + tipo, para processar uma vez só.
3. Reconciliação periódica pela API GraphQL (`Transactions`, `MeterValues`, `Connectors`), para cobrir eventos perdidos enquanto o backend estiver fora.
4. A assinatura é criada no cadastro do carregador, e recriada se sumir (checagem na reconciliação).

## Alternativas descartadas

- Consumir o RabbitMQ interno do CitrineOS: acopla ao formato interno, que não é contrato público.
- Só GraphQL por polling ou subscriptions do Hasura: serve como rede de segurança, mas a latência e o acoplamento ao schema do banco são maiores.
