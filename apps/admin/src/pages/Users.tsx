import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createUserSchema } from '@recargadupla/contracts';
import { api } from '../api';
import { RolesEditor, roleText, toGrants, type RoleRow } from '../components/RolesEditor';
import { ErrorBox, Field, fieldErrors, Loading, PageHeader } from '../components/ui';
import { useMerchants, useUsers } from '../queries';
import type { UserView } from '../types';
import { TemporaryPassword } from './TemporaryPassword';

export function Users() {
  const { data, isPending, error } = useUsers();
  const merchants = useMerchants();
  const [creating, setCreating] = useState(false);
  return (
    <section>
      <PageHeader
        title="Usuários"
        actions={
          !creating ? (
            <button type="button" onClick={() => setCreating(true)}>
              Novo usuário
            </button>
          ) : null
        }
      />
      {creating ? <UserForm onClose={() => setCreating(false)} /> : null}
      {isPending ? <Loading /> : null}
      <ErrorBox error={error} />
      {data ? (
        <table>
          <thead>
            <tr>
              <th>Nome</th>
              <th>E-mail</th>
              <th>Perfis</th>
              <th>MFA</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {data.map((u) => (
              <tr key={u.id}>
                <td>
                  <Link to={`/usuarios/${u.id}`}>{u.name}</Link>
                </td>
                <td>{u.email}</td>
                <td>{roleText(u.roles, merchants.data ?? [])}</td>
                <td>{u.twoFactorEnabled ? 'Ativo' : 'Pendente'}</td>
                <td>
                  <span className={`badge ${u.status === 'ACTIVE' ? 'ok' : 'bad'}`}>
                    {u.status === 'ACTIVE' ? 'Ativo' : 'Desativado'}
                  </span>
                  {u.mustChangePassword ? (
                    <span className="badge warn">Primeiro acesso</span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function UserForm({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const merchants = useMerchants();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roles, setRoles] = useState<RoleRow[]>([{ role: '', merchantId: '' }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ user: UserView; temporaryPassword: string }>('/admin/users', { method: 'POST', body }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['users'] }),
  });

  if (create.data) {
    return (
      <div className="card">
        <TemporaryPassword
          email={create.data.user.email}
          password={create.data.temporaryPassword}
        />
        <button type="button" onClick={onClose}>
          Concluir
        </button>
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = createUserSchema.safeParse({
      name,
      email: email.trim().toLowerCase(),
      roles: toGrants(roles),
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  };

  return (
    <form className="card form" onSubmit={submit} noValidate>
      <h2>Novo usuário</h2>
      <div className="grid-2">
        <Field label="Nome" error={errors.name}>
          <input name="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="E-mail" error={errors.email}>
          <input
            name="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
      </div>
      <RolesEditor
        rows={roles}
        onChange={setRoles}
        merchants={merchants.data ?? []}
        errors={errors}
      />
      <ErrorBox error={create.error} />
      <div className="form-actions">
        <button type="button" className="link" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" disabled={create.isPending}>
          Criar usuário
        </button>
      </div>
    </form>
  );
}
