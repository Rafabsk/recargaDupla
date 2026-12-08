import { Link, useParams } from 'react-router';
import { SESSION_STATE_LABELS, type SessionState } from '@recargadupla/contracts';
import { StopSessionButton } from '../components/SessionActions';
import { sourceLabel } from '../components/SessionsTable';
import { ErrorBox, Loading, PageHeader, SessionStateBadge } from '../components/ui';
import { fmtDateTime, fmtEnergy } from '../format';
import { useSession } from '../queries';

const SOURCE_LABELS: Record<string, string> = {
  api: 'Painel/API',
  csms: 'Carregador (via CitrineOS)',
  reconciliation: 'Reconciliação',
};

function stateLabel(s: string | null): string {
  return s ? (SESSION_STATE_LABELS[s as SessionState] ?? s) : '—';
}

export function SessionDetail() {
  const { id = '' } = useParams();
  const { data: s, isPending, error } = useSession(id);
  if (isPending) return <Loading />;
  if (error || !s) return <ErrorBox error={error} />;
  return (
    <section>
      <PageHeader
        title="Sessão de recarga"
        actions={<StopSessionButton sessionId={s.id} state={s.state} />}
      />
      <div className="card">
        <dl className="details">
          <dt>Estado</dt>
          <dd>
            <SessionStateBadge value={s.state} />
          </dd>
          <dt>Carregador</dt>
          <dd>
            <Link to={`/carregadores/${s.stationId}`}>{s.ocppIdentity ?? s.stationId}</Link> ·
            conector {s.connectorId}
          </dd>
          <dt>Origem</dt>
          <dd>{sourceLabel(s.authorizationSource)}</dd>
          <dt>Transação no CSMS</dt>
          <dd>{s.csmsTransactionId ?? '—'}</dd>
          <dt>Início confirmado pelo carregador</dt>
          <dd>{fmtDateTime(s.startedAt)}</dd>
          <dt>Fim</dt>
          <dd>{fmtDateTime(s.endedAt)}</dd>
          <dt>Energia</dt>
          <dd data-testid="session-energy">{fmtEnergy(s.energyWh)}</dd>
          <dt>Última leitura</dt>
          <dd>
            {fmtDateTime(s.lastMeterAt)} ({s.meterReadingCount} leituras)
          </dd>
          {s.stopReason ? (
            <>
              <dt>Motivo do fim</dt>
              <dd>{s.stopReason}</dd>
            </>
          ) : null}
          {s.startFailureReason ? (
            <>
              <dt>Falha ao iniciar</dt>
              <dd>{s.startFailureReason}</dd>
            </>
          ) : null}
        </dl>
      </div>
      <h2>Linha do tempo</h2>
      <ol className="timeline" data-testid="timeline">
        {s.transitions.map((t, i) => (
          <li key={i}>
            <span className="muted small">{fmtDateTime(t.at)}</span>
            <strong>
              {stateLabel(t.from)} → {stateLabel(t.to)}
            </strong>
            <span className="small">
              {SOURCE_LABELS[t.source] ?? t.source}
              {t.reason ? ` · ${t.reason}` : ''}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
