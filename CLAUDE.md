# recargaDupla: instruções para agentes e desenvolvedores

Produto comercial real de recarga de veículos elétricos. Leia `docs/progresso.md` e as ADRs em `docs/adr/` antes de mudar algo. Plano de arquitetura: https://claude.ai/artifact/QLTNhHAq7RMiUhNWzRHjGd

## Regras fundamentais

1. Não entregar protótipo: código pronto para produção, com testes.
2. Não usar dados fictícios como se fossem reais. Simuladores e dados de teste só em desenvolvimento, CI e homologação.
3. Não simular pagamento aprovado. Até existir integração real, sessões de teste usam um modo explícito sem cobrança, bloqueado em produção.
4. Não inventar integrações externas nem respostas de APIs de terceiros.
5. Nunca armazenar dados sensíveis de cartão.
6. Controle de acesso por perfil e isolamento entre estabelecimentos em toda rota.
7. Validar no frontend e de novo no backend.
8. Toda operação financeira gera trilha de auditoria.
9. Não remover funcionalidade existente sem autorização do Rafael.
10. Justificar por escrito (ADR) toda escolha de tecnologia relevante.
11. Uma etapa só fecha com testes passando, integração validada de verdade e `docs/progresso.md` atualizado.

## OCPP e CitrineOS

- Não implementar servidor OCPP próprio. O CSMS é o CitrineOS, na versão de `csms/VERSION.md`, sem alterações no núcleo e sem copiar código dele.
- O app nunca envia comandos OCPP. Só o backend, pela camada de integração (`CsmsPort`), fala com o CitrineOS.
- No backend, sessão só muda de estado por `SessionLifecycleService`, dentro de transação e com `lockStation`. Eventos do CSMS entram pelo inbox (`csms_inbox`), nunca direto.
- No OCPP 1.6 o `transactionId` do CitrineOS é por carregador: identifique transações sempre por carregador + id.
- Uma recarga só conta como iniciada quando o carregador confirma (`StartTransaction` no 1.6, `TransactionEvent` Started no 2.0.1), nunca pelo envio do comando.
- Prioridade atual: OCPP 1.6J, identificador de referência `CHARGER-001`.
- Atualizar o CitrineOS exige mudar tag e digest juntos e passar `pnpm test:csms`.

## Comandos

- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`: qualidade e testes unitários
- `pnpm csms:up` / `pnpm csms:provision` / `pnpm test:csms`: CSMS local e cenários de ponta a ponta
- `pnpm sim:charger`: simulador CHARGER-001
- `pnpm db:up` / `pnpm build` / `pnpm db:migrate` / `pnpm api:start`: banco e API do backend
- `pnpm test:api`: backend + CitrineOS + simulador de ponta a ponta (CSMS e banco no ar)
- `pnpm admin:create --email --name`: cria um administrador da plataforma (senha temporária)
- `pnpm admin:dev`: painel administrativo em http://localhost:5173
- `pnpm test:admin`: painel no navegador (Playwright) com CitrineOS, backend e simulador

## Acesso

- Toda rota exige sessão, salvo as marcadas `@Public()`. Rotas com efeito declaram `@RequirePermission`; a matriz fica em `apps/api/src/auth/permissions.ts`.
- Filtre por estabelecimento com `merchantFilter` e confira recursos com `assertCan` (responde 404 fora do escopo).
- Esquemas de entrada ficam em `packages/contracts` e são usados pelo backend e pelo painel.
- Mudança de carregador, conector ou sessão chama `notifyStation` na mesma transação.

## Convenções

- TypeScript estrito, ESM, Node 24 LTS, pnpm workspaces.
- Textos de interface, documentação e mensagens de erro em português do Brasil.
- Valores em dinheiro sempre em centavos inteiros.
- Segredos só em variáveis de ambiente ou no cofre; nunca no Git.
