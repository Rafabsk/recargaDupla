import { Link } from 'react-router';
import { fmtDateTime, fmtEnergy } from '../format';
import type { SessionView } from '../types';
import { SessionStateBadge } from './ui';

const SOURCE_LABELS: Record<string, string> = {
  TEST_NO_PAYMENT: 'Teste sem cobrança',
  PIX: 'Pix',
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

export function SessionsTable({
  sessions,
  showStation = true,
}: {
  sessions: SessionView[];
  showStation?: boolean;
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>Criada em</th>
          {showStation ? <th>Carregador</th> : null}
          <th>Conector</th>
          <th>Estado</th>
          <th>Origem</th>
          <th>Energia</th>
          <th>Fim</th>
        </tr>
      </thead>
      <tbody>
        {sessions.length === 0 ? (
          <tr>
            <td colSpan={showStation ? 7 : 6} className="muted">
              Nenhuma sessão.
            </td>
          </tr>
        ) : null}
        {sessions.map((s) => (
          <tr key={s.id}>
            <td>
              <Link to={`/sessoes/${s.id}`}>{fmtDateTime(s.createdAt)}</Link>
            </td>
            {showStation ? <td>{s.ocppIdentity ?? '—'}</td> : null}
            <td>{s.connectorId}</td>
            <td>
              <SessionStateBadge value={s.state} />
            </td>
            <td>{sourceLabel(s.authorizationSource)}</td>
            <td>{fmtEnergy(s.energyWh)}</td>
            <td>{fmtDateTime(s.endedAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
