// Adaptador do CitrineOS v2.1.0 (versão fixada em csms/VERSION.md). Usa só as
// interfaces públicas: API REST (comandos e assinaturas do OCPPRouter) e API
// GraphQL do Hasura (cadastro e consulta). Ver docs/adr/0001 e 0004.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/env.js';
import {
  CsmsRequestError,
  CsmsUnavailableError,
  type CommandDispatch,
  type CsmsPort,
  type CsmsSubscription,
  type CsmsTransaction,
  type RegisterStationInput,
} from '../csms.port.js';

const PASSWORD_RULE = /^[a-zA-Z0-9*\-_=:+|@.]{16,40}$/;

interface GqlTransaction {
  transactionId: string;
  isActive: boolean;
  connectorId: number | null;
  startTime: string | null;
  endTime: string | null;
  stoppedReason: string | null;
  StartTransaction: { meterStart: number; timestamp: string } | null;
  StopTransaction: { meterStop: number; timestamp: string; reason: string | null } | null;
}

const TRANSACTION_FIELDS = `
  transactionId
  isActive
  connectorId
  startTime
  endTime
  stoppedReason
  StartTransaction { meterStart timestamp }
  StopTransaction { meterStop timestamp reason }
`;

interface SubscriptionRow {
  id: number;
  url: string;
  onConnect: boolean;
  onClose: boolean;
  onMessage: boolean;
  sentMessage: boolean;
  messageRegexFilter: string | null;
}

@Injectable()
export class CitrineOsAdapter implements CsmsPort {
  private readonly logger = new Logger('CitrineOS');
  private token: { value: string; fetchedAt: number } | undefined;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async registerStation(input: RegisterStationInput): Promise<void> {
    if (!PASSWORD_RULE.test(input.password)) {
      throw new CsmsRequestError('senha do carregador fora da regra do CitrineOS');
    }
    const tenantId = this.config.CITRINEOS_TENANT_ID;
    const found = await this.graphql<{ ChargingStations: { id: number }[] }>(
      `query ($name: String!, $tenantId: Int!) {
        ChargingStations(where: { ocppConnectionName: { _eq: $name }, tenantId: { _eq: $tenantId } }) { id }
      }`,
      { name: input.ocppIdentity, tenantId },
    );
    let stationDbId = found.ChargingStations[0]?.id;
    if (stationDbId === undefined) {
      const now = new Date().toISOString();
      const created = await this.graphql<{ insert_ChargingStations_one: { id: number } }>(
        `mutation ($object: ChargingStations_insert_input!) {
          insert_ChargingStations_one(object: $object) { id }
        }`,
        {
          object: {
            ocppConnectionName: input.ocppIdentity,
            protocol: input.protocol,
            tenantId,
            isOnline: false,
            createdAt: now,
            updatedAt: now,
          },
        },
      );
      stationDbId = created.insert_ChargingStations_one.id;
    }

    // No OCPP 1.6 cada conector físico vira um EVSE com um conector.
    for (const n of input.connectorIds) {
      const existing = await this.graphql<{
        Evses: { id: number }[];
        Connectors: { id: number }[];
      }>(
        `query ($stationId: Int!, $n: Int!) {
          Evses(where: { stationId: { _eq: $stationId }, evseTypeId: { _eq: $n } }) { id }
          Connectors(where: { stationId: { _eq: $stationId }, connectorId: { _eq: $n } }) { id }
        }`,
        { stationId: stationDbId, n },
      );
      const now = new Date().toISOString();
      let evseDbId = existing.Evses[0]?.id;
      if (evseDbId === undefined) {
        const evse = await this.graphql<{ insert_Evses_one: { id: number } }>(
          `mutation ($object: Evses_insert_input!) { insert_Evses_one(object: $object) { id } }`,
          {
            object: {
              stationId: stationDbId,
              evseTypeId: n,
              tenantId,
              createdAt: now,
              updatedAt: now,
            },
          },
        );
        evseDbId = evse.insert_Evses_one.id;
      }
      if (existing.Connectors.length === 0) {
        await this.graphql(
          `mutation ($object: Connectors_insert_input!) { insert_Connectors_one(object: $object) { id } }`,
          {
            object: {
              stationId: stationDbId,
              evseId: evseDbId,
              connectorId: n,
              evseTypeConnectorId: 1,
              tenantId,
              createdAt: now,
              updatedAt: now,
            },
          },
        );
      }
    }

    // setOnCharger: true registra a senha que o carregador já usa, sem enviar
    // comando (o envio ao equipamento só existe para OCPP 2.x no CitrineOS).
    const res = await this.rest<{ success?: boolean; payload?: unknown }>(
      'POST',
      '/commands/setStationPassword',
      {},
      { ocppConnectionName: input.ocppIdentity, password: input.password, setOnCharger: true },
    );
    if (res.success === false) {
      throw new CsmsRequestError(`CitrineOS recusou a senha: ${JSON.stringify(res.payload)}`);
    }
  }

  async ensureEventSubscription(
    ocppIdentity: string,
    webhookUrl: string,
  ): Promise<CsmsSubscription> {
    const existing = await this.rest<SubscriptionRow[]>('GET', '/ocpprouter/subscription', {
      ocppConnectionName: ocppIdentity,
    });
    const match = (existing ?? []).find(
      (s) =>
        s.url === webhookUrl &&
        s.onConnect &&
        s.onClose &&
        s.onMessage &&
        s.sentMessage &&
        !s.messageRegexFilter,
    );
    if (match) return { subscriptionId: match.id, created: false };
    const id = await this.rest<number>(
      'POST',
      '/ocpprouter/subscription',
      {},
      {
        ocppConnectionName: ocppIdentity,
        url: webhookUrl,
        onConnect: true,
        onClose: true,
        onMessage: true,
        sentMessage: true,
      },
    );
    if (typeof id !== 'number') {
      throw new CsmsRequestError(`resposta inesperada ao criar assinatura: ${JSON.stringify(id)}`);
    }
    return { subscriptionId: id, created: true };
  }

  async createSingleUseIdTag(idTag: string): Promise<void> {
    const tenantId = this.config.CITRINEOS_TENANT_ID;
    const found = await this.graphql<{ Authorizations: { id: number }[] }>(
      `query ($idTag: citext!, $tenantId: Int!) {
        Authorizations(where: { idToken: { _eq: $idTag }, tenantId: { _eq: $tenantId } }) { id }
      }`,
      { idTag, tenantId },
    );
    if (found.Authorizations.length > 0) return;
    const now = new Date().toISOString();
    await this.graphql(
      `mutation ($object: Authorizations_insert_input!) { insert_Authorizations_one(object: $object) { id } }`,
      {
        object: {
          idToken: idTag,
          idTokenType: 'Central',
          status: 'Accepted',
          concurrentTransaction: false,
          tenantId,
          createdAt: now,
          updatedAt: now,
        },
      },
    );
  }

  async blockIdTag(idTag: string): Promise<void> {
    await this.graphql(
      `mutation ($idTag: citext!, $tenantId: Int!, $now: timestamptz!) {
        update_Authorizations(
          where: { idToken: { _eq: $idTag }, tenantId: { _eq: $tenantId } }
          _set: { status: "Blocked", updatedAt: $now }
        ) { affected_rows }
      }`,
      { idTag, tenantId: this.config.CITRINEOS_TENANT_ID, now: new Date().toISOString() },
    );
  }

  async requestStart(input: {
    ocppIdentity: string;
    connectorId: number;
    idTag: string;
  }): Promise<CommandDispatch> {
    const res = await this.rest<{ success: boolean; payload?: unknown }[]>(
      'POST',
      '/ocpp/1.6/evdriver/remoteStartTransaction',
      { identifier: input.ocppIdentity },
      { connectorId: input.connectorId, idTag: input.idTag },
    );
    return this.dispatchResult(res);
  }

  async requestStop(input: {
    ocppIdentity: string;
    transactionId: string;
  }): Promise<CommandDispatch> {
    const transactionId = Number(input.transactionId);
    if (!Number.isSafeInteger(transactionId)) {
      throw new CsmsRequestError(`transactionId OCPP 1.6 inválido: ${input.transactionId}`);
    }
    const res = await this.rest<{ success: boolean; payload?: unknown }[]>(
      'POST',
      '/ocpp/1.6/evdriver/remoteStopTransaction',
      { identifier: input.ocppIdentity },
      { transactionId },
    );
    return this.dispatchResult(res);
  }

  async findTransactionByIdTag(
    ocppIdentity: string,
    idTag: string,
  ): Promise<CsmsTransaction | null> {
    const data = await this.graphql<{ Transactions: GqlTransaction[] }>(
      `query ($station: String!, $idTag: citext!, $tenantId: Int!) {
        Transactions(
          where: {
            tenantId: { _eq: $tenantId }
            ChargingStation: { ocppConnectionName: { _eq: $station } }
            Authorization: { idToken: { _eq: $idTag } }
          }
          order_by: { id: desc }
          limit: 1
        ) { ${TRANSACTION_FIELDS} }
      }`,
      { station: ocppIdentity, idTag, tenantId: this.config.CITRINEOS_TENANT_ID },
    );
    const tx = data.Transactions[0];
    return tx ? mapTransaction(tx) : null;
  }

  async getTransaction(
    ocppIdentity: string,
    transactionId: string,
  ): Promise<CsmsTransaction | null> {
    const data = await this.graphql<{ Transactions: GqlTransaction[] }>(
      `query ($station: String!, $transactionId: String!, $tenantId: Int!) {
        Transactions(
          where: {
            tenantId: { _eq: $tenantId }
            transactionId: { _eq: $transactionId }
            ChargingStation: { ocppConnectionName: { _eq: $station } }
          }
          order_by: { id: desc }
          limit: 1
        ) { ${TRANSACTION_FIELDS} }
      }`,
      { station: ocppIdentity, transactionId, tenantId: this.config.CITRINEOS_TENANT_ID },
    );
    const tx = data.Transactions[0];
    return tx ? mapTransaction(tx) : null;
  }

  private dispatchResult(res: { success: boolean; payload?: unknown }[]): CommandDispatch {
    const first = Array.isArray(res) ? res[0] : undefined;
    if (first?.success === true) return { status: 'SENT' };
    return { status: 'NOT_SENT', detail: JSON.stringify(first?.payload ?? res) };
  }

  private async devToken(force = false): Promise<string> {
    // O token de desenvolvimento é renovado a cada 5 minutos ou após um 401.
    if (!force && this.token && Date.now() - this.token.fetchedAt < 5 * 60_000) {
      return this.token.value;
    }
    const res = await this.fetch(new URL('/dev/token', this.config.CITRINEOS_API_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roles: ['admin'], tenantId: this.config.CITRINEOS_TENANT_ID }),
    });
    if (!res.ok) throw new CsmsUnavailableError(`CitrineOS /dev/token respondeu ${res.status}`);
    const body = (await res.json()) as { accessToken?: string };
    if (!body.accessToken) throw new CsmsUnavailableError('CitrineOS não devolveu accessToken');
    this.token = { value: body.accessToken, fetchedAt: Date.now() };
    return body.accessToken;
  }

  private async rest<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    query: Record<string, string | number>,
    body?: unknown,
  ): Promise<T> {
    const url = new URL(path, this.config.CITRINEOS_API_URL);
    url.searchParams.set('tenantId', String(this.config.CITRINEOS_TENANT_ID));
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));

    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${await this.devToken(attempt > 0)}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (res.status === 401 && attempt === 0) continue;
      const text = await res.text();
      if (res.status >= 500) {
        throw new CsmsUnavailableError(
          `CitrineOS ${method} ${path} respondeu ${res.status}: ${text.slice(0, 300)}`,
        );
      }
      if (!res.ok) {
        throw new CsmsRequestError(
          `CitrineOS ${method} ${path} respondeu ${res.status}: ${text.slice(0, 300)}`,
          res.status,
        );
      }
      return (text ? JSON.parse(text) : undefined) as T;
    }
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await this.fetch(this.config.CITRINEOS_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hasura-admin-secret': this.config.HASURA_ADMIN_SECRET,
      },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status >= 500)
      throw new CsmsUnavailableError(`GraphQL do CitrineOS respondeu ${res.status}`);
    const body = (await res.json()) as { data?: T; errors?: unknown };
    if (!res.ok || body.errors) {
      throw new CsmsRequestError(
        `GraphQL do CitrineOS falhou: ${JSON.stringify(body.errors ?? res.status)}`,
        res.status,
      );
    }
    return body.data as T;
  }

  private async fetch(url: URL | string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(this.config.CSMS_HTTP_TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(`Falha de rede com o CitrineOS: ${String(err)}`);
      throw new CsmsUnavailableError('CitrineOS indisponível', { cause: err });
    }
  }
}

function mapTransaction(tx: GqlTransaction): CsmsTransaction {
  const date = (v: string | null | undefined) => (v ? new Date(v) : null);
  return {
    transactionId: tx.transactionId,
    connectorId: tx.connectorId,
    active: tx.isActive,
    startedAt: date(tx.StartTransaction?.timestamp ?? tx.startTime),
    meterStartWh: tx.StartTransaction?.meterStart ?? null,
    endedAt: date(tx.StopTransaction?.timestamp ?? tx.endTime),
    meterStopWh: tx.StopTransaction?.meterStop ?? null,
    stopReason: tx.StopTransaction?.reason ?? tx.stoppedReason ?? null,
  };
}
