# ADR 0007: Autenticação com Better Auth, MFA obrigatório e perfis próprios

- Status: aceita
- Data: 2026-12-08

## Contexto

A etapa 2 abre os painéis para pessoas reais. O plano pede login com MFA obrigatório nos painéis, perfis por papel (motorista, operador e financeiro do estabelecimento, suporte, financeiro e administrador da plataforma) e isolamento entre estabelecimentos em toda rota. As rotas `/internal/*` da etapa 1, protegidas por um token fixo, eram provisórias.

## Decisão

### Identidade: Better Auth 1.7.30

- E-mail e senha (mínimo 12 caracteres, hash scrypt da biblioteca), sem cadastro aberto: contas de painel são criadas por um administrador com senha temporária de 20 caracteres, mostrada uma vez. O primeiro administrador nasce pela linha de comando (`pnpm admin:create`).
- MFA por TOTP (RFC 6238) com 10 códigos de recuperação de uso único, pelo plugin `twoFactor`. Perfil de painel sem senha trocada ou sem MFA recebe `403` com `TROCA_DE_SENHA_OBRIGATORIA` ou `MFA_OBRIGATORIO` em qualquer rota, exceto `/me` e o próprio fluxo de configuração.
- Sessão opaca no banco (`auth_sessions`), em cookie `HttpOnly`, `SameSite=Lax` e `Secure` em produção, com 8 h de validade e renovação a cada 15 min de uso. Escolhemos sessão opaca em vez de JWT de acesso + refresh porque precisa ser revogável na hora: desativar um usuário, redefinir a senha ou trocar a senha encerra as sessões abertas imediatamente, e o WebSocket confere a sessão de novo a cada minuto.
- Limite de tentativas guardado no banco (vale para todas as instâncias): 10 logins e 10 códigos TOTP por minuto por IP. O IP vem do servidor (`x-rd-client-ip`), nunca do cliente; `TRUST_PROXY_HOPS` define quantos proxies são confiáveis.
- Usuário desativado não abre sessão (gancho `session.create.before`).
- Telemetria da biblioteca desligada. Tabelas com prefixo `auth_` no mesmo PostgreSQL, migrações nossas (Drizzle), ids UUID.

Alternativas: Auth.js e Lucia (Lucia foi descontinuado como biblioteca); provedores gerenciados (Cognito, Auth0, Clerk) acrescentariam custo por usuário ativo e tirariam os dados de identidade do nosso banco. O Better Auth é MIT, roda dentro do backend e tem TOTP, limite de tentativas e adaptador Drizzle prontos.

### Perfis e escopo: código nosso

- `user_roles(user_id, role, merchant_id)`: perfis de estabelecimento exigem `merchant_id`; perfis da plataforma não podem tê-lo (restrição `CHECK` no banco).
- A matriz de permissões fica em `apps/api/src/auth/permissions.ts` e é a única fonte. `scopeOf` devolve "todos" ou a lista de estabelecimentos; as consultas filtram por ela (`merchantFilter`) e o acesso a um recurso de outro estabelecimento responde `404`, para não revelar que ele existe.
- Guard global: toda rota exige sessão, salvo as marcadas `@Public()` (saúde, webhook do CSMS com segredo próprio, QR Code público). Rotas com efeito declaram `@RequirePermission`.
- Hoje: só o administrador da plataforma cadastra estabelecimentos, carregadores e usuários e cria sessões de teste. Suporte e operador do estabelecimento monitoram e encerram recargas. Os perfis financeiros veem cadastros e carregadores, mas não sessões nem monitoramento (os dados financeiros chegam na etapa 3).
- O administrador não pode tirar o próprio perfil de administrador, se desativar nem zerar o próprio MFA, e o sistema mantém pelo menos um administrador ativo.
- Toda alteração de usuário, perfil, estabelecimento, unidade e carregador vai para `audit_log` com quem, o quê, IP e `request_id`.

### Validação nos dois lados

Os esquemas Zod de entrada ficam em `packages/contracts` e são usados pelo backend (fonte da verdade) e pelo painel (antes de enviar). Assim a regra é a mesma nos dois lados.

## Consequências

- Rotas `/internal/*` e `INTERNAL_API_TOKEN` deixam de existir; as mesmas operações estão em `/admin/*` com sessão e perfil (migração, sem perda de funcionalidade).
- Recuperação de senha por e-mail ainda não existe (não há provedor de e-mail escolhido): o administrador gera uma senha temporária nova.
- Row Level Security no PostgreSQL como segunda barreira do isolamento fica pendente; hoje o isolamento é aplicado na API e coberto por testes de ponta a ponta.
- O cadastro do motorista (app) chega na etapa 3 e usará a mesma base de identidade com outras regras (sem MFA obrigatório).
