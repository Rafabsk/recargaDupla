# CitrineOS: versão fixada

| Item                                      | Valor                                                                                              |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Projeto                                   | [citrineos/citrineos-core](https://github.com/citrineos/citrineos-core)                            |
| Versão                                    | `v2.1.0` (release de 21/10/2026)                                                                   |
| Commit                                    | `4fd7599b91c2fb6e6065e7c9b94be69880cced27`                                                         |
| Imagem                                    | `ghcr.io/citrineos/citrineos-server:v2.1.0`                                                        |
| Digest da imagem (índice multiplataforma) | `sha256:45aedf1e5908ea9aeea29028790bfaeb51a6baf5d7c5fefb94d00e549a7aeece`                          |
| Licença                                   | Apache License 2.0 (ver [docs/licencas.md](../docs/licencas.md))                                   |
| Hasura                                    | `hasura/graphql-engine:v2.40.3.cli-migrations-v3`, com os metadados da própria imagem do CitrineOS |
| Banco do CSMS                             | `postgis/postgis:16-3.5`                                                                           |
| Broker                                    | `rabbitmq:3.13-management`                                                                         |

## Regras

- O núcleo do CitrineOS não é modificado nem copiado para este repositório. Usamos só a imagem oficial e as interfaces públicas (REST, GraphQL, OCPPRouter subscriptions).
- Toda atualização de versão muda tag **e** digest juntos, registra o motivo abaixo e só entra se `pnpm test:csms` passar.
- Para usar uma imagem construída localmente da mesma tag (por exemplo, numa rede que bloqueia o ghcr.io), defina `CITRINEOS_IMAGE`.

## Histórico

| Data       | Versão | Motivo                                                                                          |
| ---------- | ------ | ----------------------------------------------------------------------------------------------- |
| 2026-12-08 | v2.1.0 | Versão inicial. Release estável mais recente; inclui correções de OCPP 1.6 posteriores à 2.0.x. |
