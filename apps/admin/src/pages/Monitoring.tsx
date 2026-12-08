import { Link } from 'react-router';
import { CONNECTOR_TYPE_LABELS } from '@recargadupla/contracts';
import {
  ConnectivityBadge,
  ConnectorStatusBadge,
  ErrorBox,
  Loading,
  PageHeader,
  SessionStateBadge,
} from '../components/ui';
import { StartTestButton, StopSessionButton } from '../components/SessionActions';
import { fmtAgo, fmtDateTime, fmtEnergy, fmtPower } from '../format';
import { useStations } from '../queries';
import { useCan } from '../session';
import { useNow } from '../useNow';

export function Monitoring() {
  const { data, isPending, error } = useStations();
  const canWrite = useCan('stations:write');
  const now = useNow();

  const counts = {
    total: data?.length ?? 0,
    online: data?.filter((s) => s.connectivity === 'ONLINE').length ?? 0,
    charging:
      data?.flatMap((s) => s.connectors).filter((c) => c.activeSession?.state === 'CHARGING')
        .length ?? 0,
  };

  return (
    <section>
      <PageHeader title="Monitoramento" />
      {isPending ? <Loading /> : null}
      <ErrorBox error={error} />
      {data ? (
        <>
          <div className="kpis">
            <div className="kpi">
              <span>Carregadores</span>
              <strong>{counts.total}</strong>
            </div>
            <div className="kpi">
              <span>Online</span>
              <strong>{counts.online}</strong>
            </div>
            <div className="kpi">
              <span>Recargas em andamento</span>
              <strong data-testid="kpi-charging">{counts.charging}</strong>
            </div>
          </div>
          {data.length === 0 ? (
            <div className="empty">
              <p>Nenhum carregador cadastrado.</p>
              {canWrite ? <Link to="/carregadores/novo">Cadastrar carregador</Link> : null}
            </div>
          ) : null}
          <div className="station-grid">
            {data.map((station) => (
              <article
                key={station.id}
                className="card station-card"
                data-testid={`station-${station.ocppIdentity}`}
              >
                <header>
                  <div>
                    <h2>
                      <Link to={`/carregadores/${station.id}`}>{station.ocppIdentity}</Link>
                    </h2>
                    <p className="muted small">
                      {station.merchant?.tradeName ?? 'Sem estabelecimento'}
                      {station.site
                        ? ` · ${station.site.name} · ${station.site.city}/${station.site.state}`
                        : ''}
                    </p>
                  </div>
                  <ConnectivityBadge value={station.connectivity} />
                </header>
                <p className="muted small">
                  Última mensagem {fmtAgo(station.lastMessageAt, now)}
                  {station.vendor ? ` · ${station.vendor} ${station.model ?? ''}` : ''}
                </p>
                <ul className="connectors">
                  {station.connectors.map((c) => (
                    <li key={c.id} data-testid={`connector-${c.connectorId}`}>
                      <div className="connector-head">
                        <strong>Conector {c.connectorId}</strong>
                        <span className="muted small">
                          {c.connectorType
                            ? CONNECTOR_TYPE_LABELS[c.connectorType]
                            : 'Tipo não informado'}
                          {c.maxPowerW ? ` · ${fmtPower(c.maxPowerW)}` : ''}
                        </span>
                        <ConnectorStatusBadge value={c.status} />
                      </div>
                      {c.activeSession ? (
                        <div className="active-session">
                          <SessionStateBadge value={c.activeSession.state} />
                          <span>
                            Energia:{' '}
                            <strong data-testid="energy">
                              {fmtEnergy(c.activeSession.energyWh)}
                            </strong>
                          </span>
                          <span className="muted small">
                            Início {fmtDateTime(c.activeSession.startedAt)}
                          </span>
                          <Link to={`/sessoes/${c.activeSession.id}`} className="small">
                            Detalhes
                          </Link>
                          <StopSessionButton
                            sessionId={c.activeSession.id}
                            state={c.activeSession.state}
                          />
                        </div>
                      ) : (
                        <StartTestButton station={station} connector={c} />
                      )}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}
