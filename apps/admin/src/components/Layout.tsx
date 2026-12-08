import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ROLE_LABELS, type Permission } from '@recargadupla/contracts';
import { authClient } from '../auth-client';
import { useLiveUpdates } from '../live';
import { hasPermission, useMe } from '../session';

const NAV: { to: string; label: string; permission: Permission; end?: boolean }[] = [
  { to: '/', label: 'Monitoramento', permission: 'stations:read', end: true },
  { to: '/carregadores', label: 'Carregadores', permission: 'stations:read' },
  { to: '/sessoes', label: 'Sessões', permission: 'sessions:read' },
  { to: '/estabelecimentos', label: 'Estabelecimentos', permission: 'merchants:read' },
  { to: '/usuarios', label: 'Usuários', permission: 'users:manage' },
];

const LIVE_LABEL = {
  conectando: 'Conectando…',
  'ao-vivo': 'Ao vivo',
  reconectando: 'Reconectando…',
};

export function Layout({ children }: { children: ReactNode }) {
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const live = useLiveUpdates(hasPermission(me, 'monitoring:read'));

  const signOut = async () => {
    await authClient.signOut();
    queryClient.clear();
    navigate('/login', { replace: true });
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          recarga<strong>Dupla</strong>
          <span>Painel</span>
        </div>
        <nav>
          {NAV.filter((n) => hasPermission(me, n.permission)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end ?? false}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="who">
            <strong>{me.name}</strong>
            <span>{me.email}</span>
            <span className="muted">
              {[...new Set(me.roles.map((r) => ROLE_LABELS[r.role]))].join(', ')}
            </span>
          </div>
          <button type="button" className="secondary" onClick={() => void signOut()}>
            Sair
          </button>
        </div>
      </aside>
      <main className="content">
        <div className="topbar">
          {me.environment.appEnv !== 'production' ? (
            <span className="env-banner">
              Ambiente de {me.environment.appEnv}
              {me.environment.testNoPaymentEnabled ? ' · sessões de teste sem cobrança' : ''}
            </span>
          ) : (
            <span />
          )}
          {hasPermission(me, 'monitoring:read') ? (
            <span className={`live live-${live}`} data-testid="live-status">
              {LIVE_LABEL[live]}
            </span>
          ) : null}
        </div>
        {children}
      </main>
    </div>
  );
}
