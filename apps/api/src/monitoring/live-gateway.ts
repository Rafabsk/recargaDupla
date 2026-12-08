// WebSocket /ws dos painéis. Autentica pela sessão (cookie HttpOnly), confere
// a origem e repassa a cada conexão só os eventos do escopo do usuário.
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import pg from 'pg';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  can,
  panelSetupPending,
  scopeOf,
  hasAnyScope,
  type Principal,
} from '../auth/permissions.js';
import { PrincipalService } from '../auth/principal.service.js';
import { APP_CONFIG, type AppConfig } from '../config/env.js';
import { EVENTS_CHANNEL, type LiveEvent } from './events.js';

export const WS_PATH = '/ws';
const PING_MS = 25_000;
const REAUTH_MS = 60_000;

interface Client {
  socket: WebSocket;
  principal: Principal;
  headers: IncomingMessage['headers'];
  alive: boolean;
}

@Injectable()
export class LiveGateway implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('LiveGateway');
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  private readonly clients = new Set<Client>();
  private listener: pg.Client | undefined;
  private timers: NodeJS.Timeout[] = [];
  private stopping = false;

  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
    @Inject(PrincipalService) private readonly principals: PrincipalService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const server = this.adapterHost.httpAdapter.getHttpServer() as import('node:http').Server;
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      void this.handleUpgrade(req, socket, head);
    });
    await this.listen();
    this.timers.push(setInterval(() => this.ping(), PING_MS));
    this.timers.push(setInterval(() => void this.reauthenticate(), REAUTH_MS));
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    for (const t of this.timers) clearInterval(t);
    for (const c of this.clients) c.socket.close(1001, 'servidor reiniciando');
    this.wss.close();
    await this.listener?.end().catch(() => undefined);
  }

  get connectionCount(): number {
    return this.clients.size;
  }

  /** Decide se o evento pode ir para este usuário. */
  static visibleTo(principal: Principal, event: LiveEvent): boolean {
    return can(principal, 'monitoring:read', event.merchantId);
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== WS_PATH) return; // outras rotas de upgrade não são nossas
    const reject = (status: number, text: string) => {
      socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    // Proteção contra uso do cookie por outro site (Cross-Site WebSocket Hijacking).
    const origin = req.headers.origin;
    if (!origin || !this.config.PANEL_ORIGINS.includes(origin)) return reject(403, 'Forbidden');
    let principal: Principal | null;
    try {
      principal = await this.principals.fromHeaders(req.headers);
    } catch {
      return reject(500, 'Internal Server Error');
    }
    if (!principal) return reject(401, 'Unauthorized');
    if (panelSetupPending(principal) || !hasAnyScope(scopeOf(principal, 'monitoring:read'))) {
      return reject(403, 'Forbidden');
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      const client: Client = {
        socket: ws,
        principal: principal!,
        headers: req.headers,
        alive: true,
      };
      this.clients.add(client);
      ws.on('pong', () => (client.alive = true));
      ws.on('close', () => this.clients.delete(client));
      ws.on('message', () => undefined); // canal só do servidor para o painel
      ws.send(JSON.stringify({ type: 'hello', at: new Date().toISOString() }));
    });
  }

  private async listen(): Promise<void> {
    const client = new pg.Client({
      connectionString: this.config.DATABASE_URL,
      application_name: 'recargadupla-ws',
    });
    client.on('notification', (msg) => {
      if (msg.channel !== EVENTS_CHANNEL || !msg.payload) return;
      let event: LiveEvent;
      try {
        event = JSON.parse(msg.payload) as LiveEvent;
      } catch {
        return;
      }
      this.broadcast(event);
    });
    client.on('error', (err) => {
      this.logger.error(`Conexão de eventos caiu: ${err.message}`);
      this.listener = undefined;
      if (!this.stopping) setTimeout(() => void this.listen().catch(() => undefined), 2000);
    });
    await client.connect();
    await client.query(`LISTEN ${EVENTS_CHANNEL}`);
    this.listener = client;
    // Depois de reconectar, os painéis releem tudo.
    this.broadcastAll({ type: 'resync', at: new Date().toISOString() });
  }

  private broadcast(event: LiveEvent): void {
    const data = JSON.stringify(event);
    for (const c of this.clients) {
      if (LiveGateway.visibleTo(c.principal, event) && c.socket.readyState === c.socket.OPEN)
        c.socket.send(data);
    }
  }

  private broadcastAll(message: Record<string, unknown>): void {
    const data = JSON.stringify(message);
    for (const c of this.clients) if (c.socket.readyState === c.socket.OPEN) c.socket.send(data);
  }

  private ping(): void {
    for (const c of this.clients) {
      if (!c.alive) {
        c.socket.terminate();
        this.clients.delete(c);
        continue;
      }
      c.alive = false;
      c.socket.ping();
    }
  }

  /** Sessão revogada, usuário desativado ou perfil alterado derrubam a conexão. */
  private async reauthenticate(): Promise<void> {
    for (const c of [...this.clients]) {
      try {
        const principal = await this.principals.fromHeaders(c.headers);
        if (
          !principal ||
          panelSetupPending(principal) ||
          !hasAnyScope(scopeOf(principal, 'monitoring:read'))
        ) {
          c.socket.close(4401, 'sessão encerrada');
          this.clients.delete(c);
        } else {
          c.principal = principal;
        }
      } catch {
        // Falha transitória: tenta de novo no próximo ciclo.
      }
    }
  }
}
