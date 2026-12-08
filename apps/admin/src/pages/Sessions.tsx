import { useSearchParams } from 'react-router';
import { SESSION_STATE_LABELS, SESSION_STATES } from '@recargadupla/contracts';
import { SessionsTable } from '../components/SessionsTable';
import { ErrorBox, Loading, PageHeader } from '../components/ui';
import { useSessions } from '../queries';

export function Sessions() {
  const [params, setParams] = useSearchParams();
  const state = params.get('estado') ?? '';
  const { data, isPending, error } = useSessions({ ...(state ? { state } : {}), limit: 100 });
  return (
    <section>
      <PageHeader
        title="Sessões"
        actions={
          <label className="inline">
            Estado{' '}
            <select
              value={state}
              onChange={(e) => setParams(e.target.value ? { estado: e.target.value } : {})}
            >
              <option value="">Todos</option>
              {SESSION_STATES.map((s) => (
                <option key={s} value={s}>
                  {SESSION_STATE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        }
      />
      {isPending ? <Loading /> : null}
      <ErrorBox error={error} />
      {data ? <SessionsTable sessions={data} /> : null}
    </section>
  );
}
