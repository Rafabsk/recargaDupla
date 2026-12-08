import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, newIdempotencyKey } from '../api';
import { useCan, useMe } from '../session';
import type { ConnectorView, SessionDetails, StationView } from '../types';
import { ErrorBox } from './ui';

/** Inicia uma sessão de teste sem cobrança (só fora de produção, só admin). */
export function StartTestButton({
  station,
  connector,
}: {
  station: StationView;
  connector: ConnectorView;
}) {
  const me = useMe();
  const canTest = useCan('sessions:test');
  const queryClient = useQueryClient();
  // Uma chave por tentativa: um duplo clique não cria duas sessões.
  const [key, setKey] = useState(newIdempotencyKey);
  const start = useMutation({
    mutationFn: () =>
      api<SessionDetails>('/admin/sessions/test', {
        method: 'POST',
        body: { stationId: station.id, connectorId: connector.connectorId },
        headers: { 'idempotency-key': key },
      }),
    onSuccess: () => {
      setKey(newIdempotencyKey());
      void queryClient.invalidateQueries({ queryKey: ['stations'] });
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
  });
  if (!canTest || !me.environment.testNoPaymentEnabled) return null;
  const blocked =
    station.connectivity !== 'ONLINE' ||
    !!connector.activeSession ||
    ['Faulted', 'Unavailable', 'Reserved'].includes(connector.status ?? '');
  return (
    <div className="inline-action">
      <button
        type="button"
        className="secondary"
        disabled={blocked || start.isPending}
        title="Sessão de teste: sem cobrança, disponível só fora de produção"
        onClick={() => start.mutate()}
      >
        {start.isPending ? 'Iniciando…' : 'Iniciar sessão de teste'}
      </button>
      <ErrorBox error={start.error} />
    </div>
  );
}

export function StopSessionButton({ sessionId, state }: { sessionId: string; state: string }) {
  const canStop = useCan('sessions:stop');
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => api<SessionDetails>(`/admin/sessions/${sessionId}/stop`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stations'] });
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
  });
  if (!canStop || !['STARTING', 'CHARGING'].includes(state)) return null;
  return (
    <div className="inline-action">
      <button
        type="button"
        className="danger"
        disabled={stop.isPending}
        onClick={() => {
          if (window.confirm('Encerrar esta recarga agora?')) stop.mutate();
        }}
      >
        {stop.isPending ? 'Encerrando…' : 'Encerrar recarga'}
      </button>
      <ErrorBox error={stop.error} />
    </div>
  );
}
