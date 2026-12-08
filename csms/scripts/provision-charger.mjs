#!/usr/bin/env node
// Cadastra um carregador no CitrineOS e define sua senha do Security Profile 1.
//
//   CHARGER_PASSWORD=... pnpm csms:provision
//
// Usa apenas as interfaces públicas do CitrineOS: a API GraphQL (Hasura) para
// criar o registro do carregador e a API REST (/commands/setStationPassword)
// para a senha. Idempotente: rodar de novo não duplica o carregador.
//
// Variáveis:
//   CHARGER_ID            padrão CHARGER-001
//   CHARGER_PASSWORD      obrigatória; 16 a 40 caracteres [a-zA-Z0-9*-_=:+|@.]
//   CHARGER_PROTOCOL      padrão ocpp1.6
//   CITRINEOS_API_URL     padrão http://localhost:8080
//   CITRINEOS_GRAPHQL_URL padrão http://localhost:8090/v1/graphql
//   HASURA_ADMIN_SECRET   padrão dev-hasura-admin-secret (só desenvolvimento)
//   CITRINEOS_TENANT_ID   padrão 1
//   CHARGER_CONNECTORS    padrão 1 (número de conectores físicos)

const chargerId = process.env.CHARGER_ID ?? 'CHARGER-001';
const password = process.env.CHARGER_PASSWORD;
const protocol = process.env.CHARGER_PROTOCOL ?? 'ocpp1.6';
const apiUrl = process.env.CITRINEOS_API_URL ?? 'http://localhost:8080';
const graphqlUrl = process.env.CITRINEOS_GRAPHQL_URL ?? 'http://localhost:8090/v1/graphql';
const hasuraSecret = process.env.HASURA_ADMIN_SECRET ?? 'dev-hasura-admin-secret';
const tenantId = Number(process.env.CITRINEOS_TENANT_ID ?? '1');
const connectorCount = Number(process.env.CHARGER_CONNECTORS ?? '1');

if (!password || !/^[a-zA-Z0-9*\-_=:+|@.]{16,40}$/.test(password)) {
  console.error(
    'CHARGER_PASSWORD ausente ou inválida: use 16 a 40 caracteres entre a-z A-Z 0-9 * - _ = : + | @ .',
  );
  process.exit(1);
}

async function graphql(query, variables) {
  const res = await fetch(graphqlUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': hasuraSecret },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) {
    throw new Error(`GraphQL falhou: ${JSON.stringify(body.errors ?? body)}`);
  }
  return body.data;
}

async function devToken() {
  const res = await fetch(`${apiUrl}/dev/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ roles: ['admin'], tenantId }),
  });
  if (!res.ok) throw new Error(`Falha ao obter token de desenvolvimento: ${res.status}`);
  return (await res.json()).accessToken;
}

const existing = await graphql(
  `
    query ($name: String!, $tenantId: Int!) {
      ChargingStations(
        where: { ocppConnectionName: { _eq: $name }, tenantId: { _eq: $tenantId } }
      ) {
        id
        ocppConnectionName
      }
    }
  `,
  { name: chargerId, tenantId },
);

let stationId;
if (existing.ChargingStations.length > 0) {
  stationId = existing.ChargingStations[0].id;
  console.log(`Carregador ${chargerId} já cadastrado (id ${stationId}).`);
} else {
  const now = new Date().toISOString();
  const created = await graphql(
    `
      mutation ($object: ChargingStations_insert_input!) {
        insert_ChargingStations_one(object: $object) {
          id
          ocppConnectionName
        }
      }
    `,
    {
      object: {
        ocppConnectionName: chargerId,
        protocol,
        tenantId,
        isOnline: false,
        createdAt: now,
        updatedAt: now,
      },
    },
  );
  stationId = created.insert_ChargingStations_one.id;
  console.log(`Carregador ${chargerId} cadastrado (id ${stationId}).`);
}

// O CitrineOS recusa StatusNotification de conectores não cadastrados quando
// allowUnknownChargingStations está desligado. No OCPP 1.6, cada conector
// físico vira um EVSE com um conector.
for (let n = 1; n <= connectorCount; n++) {
  const found = await graphql(
    `
      query ($stationId: Int!, $n: Int!) {
        Evses(where: { stationId: { _eq: $stationId }, evseTypeId: { _eq: $n } }) {
          id
        }
        Connectors(where: { stationId: { _eq: $stationId }, connectorId: { _eq: $n } }) {
          id
        }
      }
    `,
    { stationId, n },
  );
  const now = new Date().toISOString();
  let evseDbId = found.Evses[0]?.id;
  if (!evseDbId) {
    const evse = await graphql(
      `
        mutation ($object: Evses_insert_input!) {
          insert_Evses_one(object: $object) {
            id
          }
        }
      `,
      {
        object: { stationId, evseTypeId: n, tenantId, createdAt: now, updatedAt: now },
      },
    );
    evseDbId = evse.insert_Evses_one.id;
  }
  if (found.Connectors.length === 0) {
    await graphql(
      `
        mutation ($object: Connectors_insert_input!) {
          insert_Connectors_one(object: $object) {
            id
          }
        }
      `,
      {
        object: {
          stationId,
          evseId: evseDbId,
          connectorId: n,
          evseTypeConnectorId: 1,
          tenantId,
          createdAt: now,
          updatedAt: now,
        },
      },
    );
    console.log(`Conector ${n} cadastrado.`);
  }
}

const token = await devToken();
const res = await fetch(`${apiUrl}/commands/setStationPassword?tenantId=${tenantId}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  // setOnCharger: true registra a senha que o carregador já usa, sem enviar
  // comando ao equipamento (o caminho que envia só existe para OCPP 2.x).
  body: JSON.stringify({ ocppConnectionName: chargerId, password, setOnCharger: true }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok || body.success === false) {
  console.error(`Falha ao definir a senha: ${res.status} ${JSON.stringify(body)}`);
  process.exit(1);
}
console.log(`Senha do Security Profile 1 registrada para ${chargerId}.`);
