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
- [ ] Cenários que dependem do backend (etapa 1): estado `START_FAILED` por prazo, reconciliação após queda do backend, deduplicação no inbox, carregador offline sem heartbeat
