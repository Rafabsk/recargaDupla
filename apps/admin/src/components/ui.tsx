import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';
import {
  CONNECTIVITY_LABELS,
  SESSION_STATE_LABELS,
  type Connectivity,
  type SessionState,
} from '@recargadupla/contracts';
import { ApiError } from '../api';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {actions ? <div className="actions">{actions}</div> : null}
    </header>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : 'Erro inesperado.';
  const issues = error instanceof ApiError ? error.issues : [];
  return (
    <div className="alert error" role="alert">
      <strong>{message}</strong>
      {issues.length > 0 ? (
        <ul>
          {issues.map((i) => (
            <li key={`${i.campo}-${i.erro}`}>
              {i.campo ? `${i.campo}: ` : ''}
              {i.erro}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function Loading() {
  return <p className="muted">Carregando…</p>;
}

export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string | undefined;
  hint?: string;
  children: ReactElement<Record<string, unknown>>;
}) {
  const id = useId();
  const noteId = `${id}-nota`;
  const note = error ?? hint;
  return (
    <div className={`field${error ? ' invalid' : ''}`}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': note ? noteId : undefined,
      })}
      {note ? (
        <span id={noteId} className={error ? 'field-error' : 'hint'}>
          {note}
        </span>
      ) : null}
    </div>
  );
}

const CONNECTIVITY_TONE: Record<Connectivity, string> = {
  ONLINE: 'ok',
  SEM_COMUNICACAO: 'warn',
  OFFLINE: 'bad',
};

export function ConnectivityBadge({ value }: { value: Connectivity }) {
  return (
    <span className={`badge ${CONNECTIVITY_TONE[value]}`} data-testid="connectivity">
      {CONNECTIVITY_LABELS[value]}
    </span>
  );
}

const STATE_TONE: Partial<Record<SessionState, string>> = {
  CHARGING: 'ok',
  STARTING: 'info',
  AUTHORIZED: 'info',
  STOPPING: 'warn',
  COMPLETED: 'neutral',
  START_FAILED: 'bad',
  CANCELLED: 'neutral',
  DISPUTED: 'bad',
};

export function SessionStateBadge({ value }: { value: SessionState }) {
  return (
    <span className={`badge ${STATE_TONE[value] ?? 'neutral'}`} data-testid="session-state">
      {SESSION_STATE_LABELS[value]}
    </span>
  );
}

const CONNECTOR_STATUS_LABELS: Record<string, string> = {
  Available: 'Disponível',
  Preparing: 'Preparando',
  Charging: 'Carregando',
  SuspendedEV: 'Suspenso pelo veículo',
  SuspendedEVSE: 'Suspenso pelo carregador',
  Finishing: 'Finalizando',
  Reserved: 'Reservado',
  Unavailable: 'Indisponível',
  Faulted: 'Com falha',
  Occupied: 'Ocupado',
};

export function ConnectorStatusBadge({ value }: { value: string | null }) {
  const tone =
    value === 'Available'
      ? 'ok'
      : value === 'Faulted' || value === 'Unavailable'
        ? 'bad'
        : value
          ? 'info'
          : 'neutral';
  return (
    <span className={`badge ${tone}`} data-testid="connector-status">
      {value ? (CONNECTOR_STATUS_LABELS[value] ?? value) : 'Sem status'}
    </span>
  );
}

/** Mapeia os erros de um safeParse do Zod para { campo: mensagem }. */
export function fieldErrors(
  issues: { path: PropertyKey[]; message: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = i.path.map(String).join('.');
    if (!(key in out)) out[key] = i.message;
  }
  return out;
}
