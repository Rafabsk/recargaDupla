// Cliente HTTP do painel. Sessão por cookie HttpOnly (credentials: include);
// o painel nunca vê nem guarda token.

export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export interface ApiIssue {
  campo: string;
  erro: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string | null = null,
    readonly issues: ApiIssue[] = [],
  ) {
    super(message);
  }
}

type Body = Record<string, unknown> | unknown[];

export async function api<T>(
  path: string,
  init: { method?: string; body?: Body; headers?: Record<string, string> } = {},
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? 'GET',
    credentials: 'include',
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data: unknown = text ? safeJson(text) : null;
  if (!res.ok) throw toError(res.status, data);
  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toError(status: number, data: unknown): ApiError {
  if (data && typeof data === 'object') {
    const d = data as { message?: unknown; code?: unknown; issues?: unknown };
    const message = Array.isArray(d.message)
      ? d.message.join('; ')
      : typeof d.message === 'string'
        ? d.message
        : defaultMessage(status);
    return new ApiError(
      status,
      message,
      typeof d.code === 'string' ? d.code : null,
      Array.isArray(d.issues) ? (d.issues as ApiIssue[]) : [],
    );
  }
  return new ApiError(status, defaultMessage(status));
}

function defaultMessage(status: number): string {
  if (status === 401) return 'Sua sessão expirou. Entre novamente.';
  if (status === 403) return 'Você não tem permissão para esta ação.';
  if (status === 404) return 'Não encontrado.';
  if (status === 429) return 'Muitas tentativas. Aguarde um minuto.';
  if (status >= 500) return 'Erro no servidor. Tente novamente.';
  return 'Não foi possível concluir a operação.';
}

export function newIdempotencyKey(): string {
  return `painel-${crypto.randomUUID()}`;
}
