// Simulador de carregador OCPP 1.6J.
//
// Uso exclusivo em desenvolvimento, CI e homologação. Ele não implementa um
// servidor OCPP: é um cliente (o lado do carregador) usado para validar o
// CitrineOS e, depois, o backend do recargaDupla, antes de conectar um
// carregador físico. A camada de protocolo (WebSocket, framing OCPP-J e
// validação de schema 1.6) vem da biblioteca ocpp-rpc.
import { EventEmitter } from 'node:events';
import { RPCClient } from 'ocpp-rpc';

export type ConnectorStatus =
  'Available' | 'Preparing' | 'Charging' | 'SuspendedEV' | 'Finishing' | 'Unavailable' | 'Faulted';

/** Como o simulador reage a um RemoteStartTransaction, para testar falhas. */
export type RemoteStartBehavior = 'accept' | 'reject' | 'accept-without-starting';

export interface SimulatedChargerOptions {
  /** URL do CSMS sem o identificador, por exemplo ws://localhost:8082 */
  endpoint: string;
  /** Identificador OCPP do carregador, por exemplo CHARGER-001 */
  identity: string;
  /** Senha do Security Profile 1 (HTTP Basic). Sem senha = profile 0. */
  password?: string;
  vendor?: string;
  model?: string;
  serialNumber?: string;
  firmwareVersion?: string;
  /** Potência simulada entregue ao veículo, em watts. */
  powerW?: number;
  /** Intervalo entre MeterValues, em milissegundos. */
  meterIntervalMs?: number;
  /**
   * Multiplica o tempo simulado: 60 faz cada segundo real valer um minuto de
   * recarga, para que os testes não precisem esperar horas.
   */
  timeAcceleration?: number;
  /** Estado de carga inicial do veículo simulado, em %. */
  initialSoc?: number;
  /** Capacidade da bateria simulada, em Wh. */
  batteryWh?: number;
  remoteStartBehavior?: RemoteStartBehavior;
  /** Se true, envia Authorize antes do StartTransaction num início remoto. */
  authorizeRemoteStart?: boolean;
  logger?: (line: string) => void;
}

interface ActiveTransaction {
  transactionId: number;
  connectorId: number;
  idTag: string;
  meterStartWh: number;
  startedAt: Date;
}

export interface SimulatorEvents {
  booted: [{ status: string; interval: number }];
  statusChanged: [{ connectorId: number; status: ConnectorStatus }];
  transactionStarted: [ActiveTransaction];
  meterValues: [{ transactionId: number; energyWh: number; powerW: number; soc: number }];
  transactionStopped: [{ transactionId: number; meterStopWh: number; reason: string }];
  disconnected: [];
}

const DEFAULTS = {
  vendor: 'recargaDupla',
  model: 'SIM-AC-1',
  serialNumber: 'SIM-0001',
  firmwareVersion: '0.1.0-sim',
  powerW: 7400,
  meterIntervalMs: 2000,
  timeAcceleration: 60,
  initialSoc: 30,
  batteryWh: 60000,
  remoteStartBehavior: 'accept' as RemoteStartBehavior,
  authorizeRemoteStart: false,
};

/**
 * Carregador AC de um conector, OCPP 1.6J. Responde aos comandos remotos que
 * o CitrineOS envia e reporta status, transações e medições como um
 * carregador real faria.
 */
export class SimulatedCharger extends EventEmitter<SimulatorEvents> {
  readonly options: Required<Omit<SimulatedChargerOptions, 'password' | 'logger'>> &
    Pick<SimulatedChargerOptions, 'password'>;
  private readonly log: (line: string) => void;
  private client: RPCClient | undefined;
  private heartbeatTimer: NodeJS.Timeout | undefined;
  private meterTimer: NodeJS.Timeout | undefined;
  private meterWh = 1_000_000; // leitura acumulada do medidor do carregador
  private soc: number;
  private status: ConnectorStatus = 'Available';
  private transaction: ActiveTransaction | undefined;

  constructor(options: SimulatedChargerOptions) {
    super();
    this.options = { ...DEFAULTS, ...options };
    this.soc = this.options.initialSoc;
    this.log = options.logger ?? (() => {});
  }

  get currentStatus(): ConnectorStatus {
    return this.status;
  }

  get activeTransaction(): ActiveTransaction | undefined {
    return this.transaction;
  }

  get meterReadingWh(): number {
    return this.meterWh;
  }

  /** Conecta ao CSMS e envia BootNotification. Rejeita se a conexão for recusada. */
  async start(): Promise<{ status: string; interval: number }> {
    const { endpoint, identity, password } = this.options;
    // Os tipos publicados do ocpp-rpc exigem todas as opções; as omitidas usam
    // os padrões da biblioteca.
    const client = new RPCClient({
      endpoint,
      identity,
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
      password: password ?? null,
    } as unknown as ConstructorParameters<typeof RPCClient>[0]);
    this.client = client;
    this.registerHandlers(client);
    client.on('close', () => {
      this.stopTimers();
      this.emit('disconnected');
    });

    await client.connect();
    this.log(`conectado a ${endpoint}/${identity}`);

    const boot = (await client.call('BootNotification', {
      chargePointVendor: this.options.vendor,
      chargePointModel: this.options.model,
      chargePointSerialNumber: this.options.serialNumber,
      firmwareVersion: this.options.firmwareVersion,
    })) as { status: string; interval: number; currentTime: string };
    this.log(`BootNotification: ${boot.status} (heartbeat ${boot.interval}s)`);
    this.emit('booted', { status: boot.status, interval: boot.interval });

    if (boot.status === 'Accepted') {
      this.startHeartbeat(boot.interval);
      await this.sendStatus(0, 'Available');
      await this.sendStatus(1, 'Available');
    }
    return { status: boot.status, interval: boot.interval };
  }

  /** Fecha a conexão sem encerrar transações, como uma queda de rede. */
  async disconnect(): Promise<void> {
    this.stopTimers();
    await this.client?.close({ force: true });
    this.client = undefined;
  }

  async heartbeat(): Promise<string> {
    const res = (await this.requireClient().call('Heartbeat', {})) as { currentTime: string };
    return res.currentTime;
  }

  /**
   * Inicia uma transação localmente, como faria um cartão RFID apresentado no
   * carregador. Serve para testar partidas que o backend não pediu.
   */
  async startLocalTransaction(connectorId: number, idTag: string): Promise<void> {
    if (this.transaction) throw new Error('Já existe transação em andamento');
    await this.beginTransaction(connectorId, idTag);
  }

  /** Simula o motorista desconectando o cabo durante a recarga. */
  async unplug(): Promise<void> {
    if (this.transaction) {
      await this.stopTransaction('EVDisconnected');
    }
  }

  private requireClient(): RPCClient {
    if (!this.client) throw new Error('Simulador não está conectado');
    return this.client;
  }

  private registerHandlers(client: RPCClient): void {
    client.handle('RemoteStartTransaction', async ({ params }) => {
      const p = params as { connectorId?: number; idTag: string };
      const connectorId = p.connectorId ?? 1;
      const behavior = this.options.remoteStartBehavior;
      if (behavior === 'reject' || this.transaction || this.status !== 'Available') {
        this.log(`RemoteStartTransaction rejeitado (status ${this.status})`);
        return { status: 'Rejected' };
      }
      this.log(`RemoteStartTransaction aceito, idTag ${p.idTag}`);
      if (behavior === 'accept') {
        setImmediate(() => {
          this.beginTransaction(connectorId, p.idTag).catch((err) =>
            this.log(`falha ao iniciar transação: ${String(err)}`),
          );
        });
      }
      return { status: 'Accepted' };
    });

    client.handle('RemoteStopTransaction', async ({ params }) => {
      const p = params as { transactionId: number };
      if (!this.transaction || this.transaction.transactionId !== p.transactionId) {
        this.log(`RemoteStopTransaction rejeitado para transação ${p.transactionId}`);
        return { status: 'Rejected' };
      }
      setImmediate(() => {
        this.stopTransaction('Remote').catch((err) =>
          this.log(`falha ao encerrar transação: ${String(err)}`),
        );
      });
      return { status: 'Accepted' };
    });

    client.handle('GetConfiguration', async () => ({
      configurationKey: [
        { key: 'HeartbeatInterval', readonly: false, value: '60' },
        { key: 'MeterValueSampleInterval', readonly: false, value: '60' },
        {
          key: 'MeterValuesSampledData',
          readonly: false,
          value: 'Energy.Active.Import.Register,Power.Active.Import,SoC',
        },
        { key: 'NumberOfConnectors', readonly: true, value: '1' },
        {
          key: 'AuthorizeRemoteTxRequests',
          readonly: false,
          value: String(this.options.authorizeRemoteStart),
        },
      ],
      unknownKey: [],
    }));
    client.handle('ChangeConfiguration', async () => ({ status: 'Accepted' }));
    client.handle('ChangeAvailability', async () => ({ status: 'Accepted' }));
    client.handle('UnlockConnector', async () => ({ status: 'Unlocked' }));
    client.handle('Reset', async () => ({ status: 'Accepted' }));
    client.handle('ClearCache', async () => ({ status: 'Accepted' }));
    client.handle('DataTransfer', async () => ({ status: 'UnknownVendorId' }));
    client.handle('TriggerMessage', async ({ params }) => {
      const p = params as { requestedMessage: string; connectorId?: number };
      setImmediate(() => {
        this.answerTrigger(p.requestedMessage, p.connectorId).catch((err) =>
          this.log(`falha no TriggerMessage: ${String(err)}`),
        );
      });
      return { status: 'Accepted' };
    });
  }

  private async answerTrigger(message: string, connectorId?: number): Promise<void> {
    switch (message) {
      case 'Heartbeat':
        await this.heartbeat();
        break;
      case 'StatusNotification':
        await this.sendStatus(connectorId ?? 1, this.status);
        break;
      case 'MeterValues':
        await this.sendMeterValues();
        break;
      default:
        this.log(`TriggerMessage ${message} ignorado pelo simulador`);
    }
  }

  private async beginTransaction(connectorId: number, idTag: string): Promise<void> {
    const client = this.requireClient();
    await this.sendStatus(connectorId, 'Preparing');

    if (this.options.authorizeRemoteStart) {
      const auth = (await client.call('Authorize', { idTag })) as {
        idTagInfo: { status: string };
      };
      if (auth.idTagInfo.status !== 'Accepted') {
        this.log(`Authorize recusado: ${auth.idTagInfo.status}`);
        await this.sendStatus(connectorId, 'Available');
        return;
      }
    }

    const meterStartWh = Math.round(this.meterWh);
    const startedAt = new Date();
    const res = (await client.call('StartTransaction', {
      connectorId,
      idTag,
      meterStart: meterStartWh,
      timestamp: startedAt.toISOString(),
    })) as { transactionId: number; idTagInfo: { status: string } };

    if (res.idTagInfo.status !== 'Accepted') {
      // Pela especificação 1.6, o carregador encerra a transação recusada.
      this.log(`StartTransaction recusado: ${res.idTagInfo.status}`);
      this.transaction = {
        transactionId: res.transactionId,
        connectorId,
        idTag,
        meterStartWh,
        startedAt,
      };
      await this.stopTransaction('DeAuthorized');
      return;
    }

    this.transaction = {
      transactionId: res.transactionId,
      connectorId,
      idTag,
      meterStartWh,
      startedAt,
    };
    this.log(`StartTransaction aceito, transactionId ${res.transactionId}`);
    this.emit('transactionStarted', this.transaction);
    await this.sendStatus(connectorId, 'Charging');
    this.startMetering();
  }

  private async stopTransaction(reason: string): Promise<void> {
    const tx = this.transaction;
    if (!tx) return;
    this.stopMetering();
    const client = this.requireClient();
    await this.sendStatus(tx.connectorId, 'Finishing');
    const meterStopWh = Math.round(this.meterWh);
    await client.call('StopTransaction', {
      transactionId: tx.transactionId,
      idTag: tx.idTag,
      meterStop: meterStopWh,
      timestamp: new Date().toISOString(),
      reason,
    });
    this.transaction = undefined;
    this.log(`StopTransaction enviado, ${meterStopWh - tx.meterStartWh} Wh, motivo ${reason}`);
    this.emit('transactionStopped', { transactionId: tx.transactionId, meterStopWh, reason });
    await this.sendStatus(tx.connectorId, 'Available');
  }

  private async sendStatus(connectorId: number, status: ConnectorStatus): Promise<void> {
    if (connectorId > 0) this.status = status;
    await this.requireClient().call('StatusNotification', {
      connectorId,
      errorCode: 'NoError',
      status,
      timestamp: new Date().toISOString(),
    });
    this.emit('statusChanged', { connectorId, status });
  }

  private startHeartbeat(intervalSeconds: number): void {
    const ms = Math.max(intervalSeconds, 1) * 1000;
    this.heartbeatTimer = setInterval(() => {
      this.heartbeat().catch((err) => this.log(`falha no heartbeat: ${String(err)}`));
    }, ms);
    this.heartbeatTimer.unref();
  }

  private startMetering(): void {
    this.meterTimer = setInterval(() => {
      this.sendMeterValues().catch((err) => this.log(`falha no MeterValues: ${String(err)}`));
    }, this.options.meterIntervalMs);
    this.meterTimer.unref();
  }

  private async sendMeterValues(): Promise<void> {
    const tx = this.transaction;
    if (!tx) return;
    const { powerW, meterIntervalMs, timeAcceleration, batteryWh } = this.options;
    const simulatedHours = (meterIntervalMs * timeAcceleration) / 3_600_000;
    const deliveredWh = this.soc >= 100 ? 0 : powerW * simulatedHours;
    this.meterWh += deliveredWh;
    this.soc = Math.min(100, this.soc + (deliveredWh / batteryWh) * 100);
    const currentPowerW = this.soc >= 100 ? 0 : powerW;
    const energyWh = Math.round(this.meterWh);

    await this.requireClient().call('MeterValues', {
      connectorId: tx.connectorId,
      transactionId: tx.transactionId,
      meterValue: [
        {
          timestamp: new Date().toISOString(),
          sampledValue: [
            {
              value: String(energyWh),
              measurand: 'Energy.Active.Import.Register',
              unit: 'Wh',
              context: 'Sample.Periodic',
            },
            {
              value: String(currentPowerW),
              measurand: 'Power.Active.Import',
              unit: 'W',
              context: 'Sample.Periodic',
            },
            {
              value: this.soc.toFixed(1),
              measurand: 'SoC',
              unit: 'Percent',
              context: 'Sample.Periodic',
            },
          ],
        },
      ],
    });
    this.emit('meterValues', {
      transactionId: tx.transactionId,
      energyWh,
      powerW: currentPowerW,
      soc: this.soc,
    });
  }

  private stopMetering(): void {
    if (this.meterTimer) clearInterval(this.meterTimer);
    this.meterTimer = undefined;
  }

  private stopTimers(): void {
    this.stopMetering();
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
  }
}
