# Progresso por etapa

Plano completo: [documento de arquitetura](https://claude.ai/artifact/QLTNhHAq7RMiUhNWzRHjGd).

## Etapa 0: fundação e CitrineOS

Concluído:

- [x] Monorepo pnpm com TypeScript estrito, ESLint, Prettier e CI no GitHub Actions
- [x] CitrineOS v2.1.0 em Docker com imagem fixada por digest (`csms/`)
- [x] Somente Security Profile 1 exposto, sem aceitar carregadores desconhecidos
- [x] Cadastro idempotente do `CHARGER-001` (carregador, EVSE, conector e senha) por interfaces públicas
- [x] Simulador OCPP 1.6J roteirizável (`tools/charger-simulator`) com 6 testes unitários
- [x] 8 cenários de ponta a ponta contra o CitrineOS real (`tests/csms-e2e`), rodando no CI
- [x] Mecanismo de eventos comprovado e documentado (ADR 0002)

Cenários 1.6J cobertos hoje:

- [x] BootNotification aceito e carregador online no CitrineOS
- [x] Heartbeat com a hora do CSMS
- [x] Senha errada recusada
- [x] Identificador não cadastrado recusado
- [x] Conexão, Boot e StatusNotification entregues por webhook
- [x] Recarga completa: comando remoto, StartTransaction, MeterValues, parada remota, StopTransaction e transação gravada com a energia medida
- [x] Carregador que recusa o início não gera transação
- [x] idTag desconhecido recusado pelo CSMS no StartTransaction

Pendências:

- [ ] Validação complementar com o EVerest em OCPP 1.6
- [ ] Security Profile 2 (TLS) no ambiente local
- [x] Cenários que dependem do backend: feitos na etapa 1 (abaixo), exceto carregador offline sem heartbeat

## Etapa 1: integração do backend com o CitrineOS

Concluído:

- [x] Backend `apps/api`: NestJS 12 + Fastify, Drizzle, PostgreSQL próprio, configuração validada na partida (ADR 0004)
- [x] `CsmsPort` + `CitrineOsAdapter` só com interfaces públicas do CitrineOS (ADR 0005)
- [x] Cadastro de carregador pela API: CitrineOS (carregador, EVSE, conectores, senha) + backend + assinatura de eventos
- [x] Webhook com segredo no caminho, inbox idempotente e casamento pedido/resposta OCPP-J (ADR 0006)
- [x] Normalização OCPP 1.6J validada com eventos reais capturados do CitrineOS (`apps/api/src/csms/__fixtures__`)
- [x] Máquina de estados da sessão com histórico e auditoria imutáveis
- [x] idTag de uso único por sessão, bloqueado no fim
- [x] Modo `TEST_NO_PAYMENT` (sem cobrança), recusado na partida em produção
- [x] Reconciliação periódica com lock entre instâncias
- [x] 23 testes unitários na API e 7 no simulador
- [x] 12 cenários de ponta a ponta (`tests/api-e2e`) no CI, com a imagem oficial do CitrineOS

Cenários de ponta a ponta cobertos:

- [x] Cadastro, boot, status e conexão acompanhados pelo backend
- [x] API interna recusa acesso sem credencial e dados inválidos
- [x] Sessão completa: só vira CHARGING com o StartTransaction; energia igual à do medidor; idTag bloqueado; idempotência (mesma chave devolve a mesma sessão, chave com outro pedido é recusada); segundo pedido no conector recusado
- [x] Carregador recusa o início: `START_FAILED` sem transação
- [x] Carregador aceita e não inicia: `START_FAILED` no prazo; partida tardia recusada pelo CSMS, encerrada pelo carregador e registrada sem cobrança
- [x] Cabo desconectado: sessão termina sem pedido de parada
- [x] Backend fora do ar no fim da recarga: reconciliação fecha a sessão com os dados do CSMS
- [x] Eventos fora de ordem: a resposta espera o pedido e é aplicada
- [x] Webhook repetido processado uma vez; segredo errado e corpo inválido recusados
- [x] Assinatura apagada no CSMS é recriada
- [x] API não sobe em produção com `TEST_NO_PAYMENT` ligado
- [x] 100 sessões seguidas, todas `COMPLETED`, energia conferida, nenhum evento falho ou pendente

Achado: no OCPP 1.6 o CitrineOS numera `transactionId` por carregador. O backend usa carregador + transação como chave, e o teste da etapa 0 que consultava só pelo `transactionId` foi corrigido.

Pendências:

- [ ] Autenticação de produção do CitrineOS (OIDC); hoje só o modo `localDev`, recusado em produção
- [ ] Carregador offline sem heartbeat (detecção por `lastMessageAt`), junto com o painel de operação
- [ ] Rotas internas protegidas por token provisório até a etapa 2 (Better Auth + RBAC)
- [ ] Validação complementar com o EVerest e Security Profile 2 (herdadas da etapa 0)
