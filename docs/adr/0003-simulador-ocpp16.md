# ADR 0003: Simulador OCPP 1.6J próprio para testes, EVerest para validação realista

- Status: aceita
- Data: 2026-12-08

## Contexto

Precisamos validar toda a integração antes de ter o carregador físico, de forma automática no CI. O EVerest, recomendado pelo CitrineOS, é um firmware completo em contêineres pesados, configurado por arquivos internos da imagem, e difícil de controlar cenário a cenário (recusar um início, cair no meio da recarga).

## Decisão

- `tools/charger-simulator`: um cliente OCPP 1.6J roteirizável, usando a biblioteca `ocpp-rpc` (MIT) para WebSocket, framing OCPP-J e validação de schema. Ele é o lado do carregador, não um servidor OCPP, e existe só para desenvolvimento, CI e homologação.
- O EVerest em modo 1.6 entra como validação complementar, mais próxima de um firmware real, numa próxima entrega.

## Consequências

- Os cenários de `tests/csms-e2e` rodam em segundos no CI e cobrem casos de falha que o EVerest não expõe facilmente.
- O simulador nunca deve apontar para o CSMS de produção.
