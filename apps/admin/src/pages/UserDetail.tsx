import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { setRolesSchema } from '@recargadupla/contracts';
import { api } from '../api';
import { RolesEditor, toGrants, type RoleRow } from '../components/RolesEditor';
import { ErrorBox, fieldErrors, Loading, PageHeader } from '../components/ui';
import { fmtDateTime } from '../format';
import { useMerchants, useUser } from '../queries';
import { useMe } from '../session';
import type { UserView } from '../types';
import { TemporaryPassword } from './TemporaryPassword';

export function UserDetail() {
  const { id = '' } = useParams();
  const me = useMe();
  const queryClient = useQueryClient();
  const { data: u, isPending, error } = useUser(id);
  const merchants = useMerchants();
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tempPassword, setTempPassword] = useState<string | null>(null);

  useEffect(() => {
    if (u) setRoles(u.roles.map((r) => ({ role: r.role, merchantId: r.merchantId ?? '' })));
  }, [u]);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['users'] });
  const saveRoles = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<UserView>(`/admin/users/${id}/roles`, { method: 'PUT', body }),
    onSuccess: refresh,
  });
  const setStatus = useMutation({
    mutationFn: (status: 'ACTIVE' | 'DISABLED') =>
      api<UserView>(`/admin/users/${id}/status`, { method: 'PUT', body: { status } }),
    onSuccess: refresh,
  });
  const resetPassword = useMutation({
    mutationFn: () =>
      api<{ temporaryPassword: string }>(`/admin/users/${id}/reset-password`, { method: 'POST' }),
    onSuccess: (r) => {
      setTempPassword(r.temporaryPassword);
      refresh();
    },
  });
  const resetMfa = useMutation({
    mutationFn: () => api<UserView>(`/admin/users/${id}/reset-mfa`, { method: 'POST' }),
    onSuccess: refresh,
  });

  if (isPending) return <Loading />;
  if (error || !u) return <ErrorBox error={error} />;
  const self = u.id === me.id;

  return (
    <section>
      <PageHeader title={u.name} />
      <div className="card">
        <dl className="details">
          <dt>E-mail</dt>
          <dd>{u.email}</dd>
          <dt>Situação</dt>
          <dd>
            <span className={`badge ${u.status === 'ACTIVE' ? 'ok' : 'bad'}`}>
              {u.status === 'ACTIVE' ? 'Ativo' : 'Desativado'}
            </span>
          </dd>
          <dt>Verificação em duas etapas</dt>
          <dd>{u.twoFactorEnabled ? 'Ativa' : 'Pendente'}</dd>
          <dt>Primeiro acesso pendente</dt>
          <dd>{u.mustChangePassword ? 'Sim' : 'Não'}</dd>
          <dt>Criado em</dt>
          <dd>{fmtDateTime(u.createdAt)}</dd>
        </dl>
      </div>

      <form
        className="card form"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = setRolesSchema.safeParse({ roles: toGrants(roles) });
          if (!parsed.success) {
            setErrors(fieldErrors(parsed.error.issues));
            return;
          }
          setErrors({});
          saveRoles.mutate(parsed.data);
        }}
        noValidate
      >
        <RolesEditor
          rows={roles}
          onChange={setRoles}
          merchants={merchants.data ?? []}
          errors={errors}
        />
        <ErrorBox error={saveRoles.error} />
        {saveRoles.isSuccess ? <p className="alert ok">Perfis salvos.</p> : null}
        <div className="form-actions">
          <button type="submit" disabled={saveRoles.isPending}>
            Salvar perfis
          </button>
        </div>
      </form>

      <div className="card">
        <h2>Acesso</h2>
        {tempPassword ? <TemporaryPassword email={u.email} password={tempPassword} /> : null}
        <ErrorBox error={setStatus.error ?? resetPassword.error ?? resetMfa.error} />
        <div className="button-row">
          <button
            type="button"
            className="secondary"
            disabled={resetPassword.isPending}
            onClick={() => {
              if (
                window.confirm(
                  'Gerar uma senha temporária nova? As sessões abertas dessa pessoa serão encerradas.',
                )
              )
                resetPassword.mutate();
            }}
          >
            Gerar senha temporária
          </button>
          <button
            type="button"
            className="secondary"
            disabled={resetMfa.isPending || !u.twoFactorEnabled || self}
            onClick={() => {
              if (
                window.confirm(
                  'Remover a verificação em duas etapas? A pessoa vai cadastrá-la de novo no próximo acesso.',
                )
              )
                resetMfa.mutate();
            }}
          >
            Redefinir verificação em duas etapas
          </button>
          <button
            type="button"
            className={u.status === 'ACTIVE' ? 'danger' : 'secondary'}
            disabled={setStatus.isPending || self}
            onClick={() => {
              const next = u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
              if (
                next === 'ACTIVE' ||
                window.confirm('Desativar o acesso? As sessões abertas serão encerradas.')
              )
                setStatus.mutate(next);
            }}
          >
            {u.status === 'ACTIVE' ? 'Desativar acesso' : 'Reativar acesso'}
          </button>
        </div>
        {self ? (
          <p className="muted small">
            Você não pode desativar o próprio acesso nem redefinir o próprio MFA aqui.
          </p>
        ) : null}
      </div>
    </section>
  );
}
