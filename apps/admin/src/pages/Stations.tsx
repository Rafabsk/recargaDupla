import { Link } from 'react-router';
import { ConnectivityBadge, ErrorBox, Loading, PageHeader } from '../components/ui';
import { fmtAgo } from '../format';
import { useStations } from '../queries';
import { useCan } from '../session';
import { useNow } from '../useNow';

export function Stations() {
  const { data, isPending, error } = useStations();
  const canWrite = useCan('stations:write');
  const now = useNow();
  return (
    <section>
      <PageHeader
        title="Carregadores"
        actions={
          canWrite ? (
            <Link className="button" to="/carregadores/novo">
              Cadastrar carregador
            </Link>
          ) : null
        }
      />
      {isPending ? <Loading /> : null}
      <ErrorBox error={error} />
      {data ? (
        <table>
          <thead>
            <tr>
              <th>Identificador OCPP</th>
              <th>Estabelecimento / unidade</th>
              <th>Conectores</th>
              <th>Fabricante / modelo</th>
              <th>Comunicação</th>
              <th>Última mensagem</th>
            </tr>
          </thead>
          <tbody>
            {data.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">
                  Nenhum carregador cadastrado.
                </td>
              </tr>
            ) : null}
            {data.map((s) => (
              <tr key={s.id}>
                <td>
                  <Link to={`/carregadores/${s.id}`}>{s.ocppIdentity}</Link>
                </td>
                <td>
                  {s.merchant?.tradeName ?? '—'}
                  {s.site ? <span className="muted"> · {s.site.name}</span> : null}
                </td>
                <td>{s.connectors.length}</td>
                <td>{s.vendor ? `${s.vendor} ${s.model ?? ''}` : '—'}</td>
                <td>
                  <ConnectivityBadge value={s.connectivity} />
                </td>
                <td>{fmtAgo(s.lastMessageAt, now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
