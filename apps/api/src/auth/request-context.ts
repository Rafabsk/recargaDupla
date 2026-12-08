import { AsyncLocalStorage } from 'node:async_hooks';
import type { Principal } from './permissions.js';

export interface RequestContext {
  requestId: string;
  ip: string | null;
  principal?: Principal;
}

/** Contexto da requisição corrente, usado pela auditoria (quem, de onde, qual requisição). */
export const requestContext = new AsyncLocalStorage<RequestContext>();

export function currentContext(): RequestContext | undefined {
  return requestContext.getStore();
}
