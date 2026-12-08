// Configuração HTTP da API: contexto da requisição, cabeçalhos de segurança,
// CORS dos painéis, limite de requisições e a ponte para o Better Auth.
import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AUTH, AUTH_BASE_PATH, CLIENT_IP_HEADER, type Auth } from '../auth/better-auth.js';
import { requestContext } from '../auth/request-context.js';
import type { AppConfig } from '../config/env.js';

export async function setupHttp(app: NestFastifyApplication, config: AppConfig): Promise<void> {
  const fastify = app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  const auth = app.get<Auth>(AUTH);

  fastify.addHook('onRequest', (req, reply, done) => {
    reply.header('x-request-id', req.id);
    requestContext.enterWith({ requestId: String(req.id), ip: req.ip ?? null });
    done();
  });

  await fastify.register(helmet, {
    // A API só serve JSON e SVG; a política mais restrita possível.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  await fastify.register(cors, {
    origin: config.PANEL_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', 'idempotency-key'],
    maxAge: 600,
  });
  await fastify.register(rateLimit, {
    max: config.RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    // O webhook do CSMS vem da rede privada e não pode ser limitado.
    allowList: (req) => req.url.startsWith('/csms/webhook/') || req.url === '/health',
    errorResponseBuilder: () => ({
      statusCode: 429,
      message: 'Muitas requisições. Tente de novo em instantes.',
    }),
  });

  // Ponte Fastify -> Better Auth (API Fetch).
  fastify.route({
    method: ['GET', 'POST'],
    url: `${AUTH_BASE_PATH}/*`,
    handler: async (req: FastifyRequest, reply: FastifyReply) => {
      const url = new URL(req.url, config.PUBLIC_API_URL);
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined || key.toLowerCase() === CLIENT_IP_HEADER) continue;
        headers.append(key, Array.isArray(value) ? value.join(', ') : value);
      }
      headers.set(CLIENT_IP_HEADER, req.ip);
      const response = await auth.handler(
        new Request(url, {
          method: req.method,
          headers,
          ...(req.body !== undefined && req.method !== 'GET'
            ? { body: JSON.stringify(req.body) }
            : {}),
        }),
      );
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() !== 'set-cookie') reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) reply.header('set-cookie', cookies);
      return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : null);
    },
  });
}

export function genRequestId(): string {
  return randomUUID();
}
