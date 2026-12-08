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
- [x] Carregador offline sem heartbeat (detecção por `lastMessageAt`): feito na etapa 2
- [x] Rotas internas com token provisório: substituídas pelas rotas autenticadas `/admin/*` na etapa 2
- [ ] Validação complementar com o EVerest e Security Profile 2 (herdadas da etapa 0)

## Etapa 2: login, perfis, cadastros e monitoramento

Critério de saída: o administrador cadastra o `CHARGER-001` e acompanha a recarga simulada ao vivo. Comprovado pelo teste do painel no navegador (`tests/admin-e2e`), com CitrineOS, backend e simulador reais.

Concluído:

- [x] Login com e-mail e senha (Better Auth), sessão revogável em cookie `HttpOnly`, limite de tentativas (ADR 0007)
- [x] Primeiro acesso obrigatório: troca da senha temporária e MFA por TOTP com 10 códigos de recuperação
- [x] Perfis com escopo por estabelecimento em toda rota; recurso de outro estabelecimento responde 404
- [x] Gestão de usuários pelo administrador: criar, perfis, desativar, senha temporária nova, redefinir MFA
- [x] Primeiro administrador pela linha de comando (`pnpm admin:create`)
- [x] Estabelecimentos (CNPJ validado) e unidades (endereço, UF, CEP)
- [x] Cadastro de carregador pelo painel no CitrineOS e no backend, com tipo e potência dos conectores e senha OCPP gerada
- [x] QR Code opaco por conector, SVG para impressão e consulta pública `GET /public/connectors/:código`
- [x] Monitoramento ao vivo: `pg_notify` na transação + WebSocket `/ws` filtrado por escopo (ADR 0008)
- [x] Carregador "sem comunicação" quando para de mandar mensagens, com auditoria
- [x] Auditoria com usuário, IP e `request_id`
- [x] Cabeçalhos de segurança, CORS restrito às origens dos painéis e limite geral de chamadas
- [x] Painel administrativo `apps/admin` (React + Vite): monitoramento, carregadores, sessões, estabelecimentos e usuários
- [x] Regras de validação compartilhadas entre painel e backend (`packages/contracts`)
- [x] Testes: 35 unitários na API, 7 nos contratos, 7 no simulador; 23 cenários de ponta a ponta da API; 1 de ponta a ponta do painel

Cenários de ponta a ponta novos (`tests/api-e2e/src/access.e2e.test.ts`):

- [x] Senha temporária obriga troca de senha e MFA antes de qualquer rota; novo login pede o código TOTP
- [x] Usuário desativado perde a sessão na hora e não entra; senha temporária nova encerra as sessões
- [x] Administrador não remove o próprio perfil, não se desativa e não zera o próprio MFA
- [x] Operador vê e encerra só o que é do próprio estabelecimento
- [x] Financeiro do estabelecimento não monitora nem encerra recargas
- [x] Só o administrador cadastra e cria sessões de teste
- [x] WebSocket recusa sem sessão e de outra origem e entrega só os eventos do escopo
- [x] QR Code público mostra o conector e some com o estabelecimento suspenso
- [x] Carregador silencioso vira "sem comunicação" e volta ao responder
- [x] Muitas tentativas de login seguidas recebem 429

Pendências:

- [ ] Row Level Security no PostgreSQL como segunda barreira do isolamento (hoje aplicado na API e testado)
- [ ] Recuperação de senha e convite por e-mail (falta escolher o provedor de e-mail)
- [ ] Painel do estabelecimento (mesma base, escopo do usuário) e consulta da auditoria no painel
- [ ] Autenticação de produção do CitrineOS (OIDC), validação com EVerest e Security Profile 2 (herdadas)
