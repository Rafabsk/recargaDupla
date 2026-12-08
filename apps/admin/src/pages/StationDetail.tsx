import { Link, useParams } from 'react-router';
import { CONNECTOR_TYPE_LABELS } from '@recargadupla/contracts';
import { API_URL } from '../api';
import { StartTestButton, StopSessionButton } from '../components/SessionActions';
import { SessionsTable } from '../components/SessionsTable';
import {
  ConnectivityBadge,
  ConnectorStatusBadge,
  ErrorBox,
  Loading,
  PageHeader,
  SessionStateBadge,
} from '../components/ui';
import { fmtAgo, fmtDateTime, fmtEnergy, fmtPower } from '../format';
import { useSessions, useStation } from '../queries';
import { useCan } from '../session';
import { useNow } from '../useNow';

export function StationDetail() {
  const { id = '' } = useParams();
  const { data: station, isPending, error } = useStation(id);
  const canSessions = useCan('sessions:read');
  const sessions = useSessions({ stationId: id, limit: 20 });
  const now = useNow();

  if (isPending) return <Loading />;
  if (error || !station) return <ErrorBox error={error} />;

  return (
    <section>
      <PageHeader
        title={station.ocppIdentity}
        actions={
          <button type="button" className="secondary" onClick={() => window.print()}>
            Imprimir QR Codes
          </button>
        }
      />
      <div className="card no-print">
        <dl className="details">
          <dt>Comunicação</dt>
          <dd>
            <ConnectivityBadge value={station.connectivity} />
          </dd>
          <dt>Estabelecimento</dt>
          <dd>
            {station.merchant ? (
              <Link to={`/estabelecimentos/${station.merchant.id}`}>
                {station.merchant.tradeName}
              </Link>
            ) : (
              '—'
            )}
          </dd>
          <dt>Unidade</dt>
          <dd>
            {station.site
              ? `${station.site.name} · ${station.site.city}/${station.site.state}`
              : '—'}
          </dd>
          <dt>Protocolo</dt>
          <dd>{station.protocol}</dd>
          <dt>Fabricante / modelo</dt>
          <dd>
            {station.vendor
              ? `${station.vendor} ${station.model ?? ''}`
              : 'Ainda não informado (aguardando BootNotification)'}
          </dd>
          <dt>Número de série</dt>
          <dd>{station.serialNumber ?? '—'}</dd>
          <dt>Firmware</dt>
          <dd>{station.firmwareVersion ?? '—'}</dd>
          <dt>Última mensagem</dt>
          <dd>
            {fmtDateTime(station.lastMessageAt)} ({fmtAgo(station.lastMessageAt, now)})
          </dd>
          <dt>Último boot</dt>
          <dd>{fmtDateTime(station.lastBootAt)}</dd>
        </dl>
      </div>

      <h2 className="no-print">Conectores</h2>
      <div className="qr-grid">
        {station.connectors.map((c) => (
          <article key={c.id} className="card qr-card" data-testid={`connector-${c.connectorId}`}>
            <header>
              <h3>Conector {c.connectorId}</h3>
              <span className="no-print">
                <ConnectorStatusBadge value={c.status} />
              </span>
            </header>
            <p className="muted small">
              {c.connectorType ? CONNECTOR_TYPE_LABELS[c.connectorType] : 'Tipo não informado'}
              {c.maxPowerW ? ` · ${fmtPower(c.maxPowerW)}` : ''}
            </p>
            {c.qrCode ? (
              <>
                <img
                  className="qr"
                  src={`${API_URL}/admin/stations/${station.id}/connectors/${c.connectorId}/qr.svg`}
                  alt={`QR Code do conector ${c.connectorId}`}
                  width={200}
                  height={200}
                />
                <p className="qr-code-text">
                  Código <strong data-testid="qr-code">{c.qrCode}</strong>
                </p>
                <p className="muted small no-print">{c.qrUrl}</p>
              </>
            ) : (
              <p className="muted">Sem QR Code.</p>
            )}
            <div className="no-print">
              {c.activeSession ? (
                <div className="active-session">
                  <SessionStateBadge value={c.activeSession.state} />
                  <span>Energia: {fmtEnergy(c.activeSession.energyWh)}</span>
                  <Link to={`/sessoes/${c.activeSession.id}`}>Detalhes</Link>
                  <StopSessionButton sessionId={c.activeSession.id} state={c.activeSession.state} />
                </div>
              ) : (
                <StartTestButton station={station} connector={c} />
              )}
            </div>
          </article>
        ))}
      </div>

      {canSessions ? (
        <div className="no-print">
          <h2>Sessões recentes</h2>
          <ErrorBox error={sessions.error} />
          {sessions.data ? (
            <SessionsTable sessions={sessions.data} showStation={false} />
          ) : (
            <Loading />
          )}
        </div>
      ) : null}
    </section>
  );
}
