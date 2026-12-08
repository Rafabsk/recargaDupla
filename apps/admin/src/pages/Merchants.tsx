import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { merchantSchema } from '@recargadupla/contracts';
import { api } from '../api';
import { ErrorBox, Field, fieldErrors, Loading, PageHeader } from '../components/ui';
import { fmtCnpj } from '../format';
import { useMerchants } from '../queries';
import { useCan } from '../session';
import type { Merchant } from '../types';

export function Merchants() {
  const { data, isPending, error } = useMerchants();
  const canWrite = useCan('merchants:write');
  const [creating, setCreating] = useState(false);
  return (
    <section>
      <PageHeader
        title="Estabelecimentos"
        actions={
          canWrite && !creating ? (
            <button type="button" onClick={() => setCreating(true)}>
              Novo estabelecimento
            </button>
          ) : null
        }
      />
      {creating ? <MerchantForm onClose={() => setCreating(false)} /> : null}
      {isPending ? <Loading /> : null}
      <ErrorBox error={error} />
      {data ? (
        <table>
          <thead>
            <tr>
              <th>Nome fantasia</th>
              <th>Razão social</th>
              <th>CNPJ</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {data.length === 0 ? (
              <tr>
                <td colSpan={4} className="muted">
                  Nenhum estabelecimento cadastrado.
                </td>
              </tr>
            ) : null}
            {data.map((m) => (
              <tr key={m.id}>
                <td>
                  <Link to={`/estabelecimentos/${m.id}`}>{m.tradeName}</Link>
                </td>
                <td>{m.legalName}</td>
                <td>{fmtCnpj(m.cnpj)}</td>
                <td>
                  <span className={`badge ${m.status === 'ACTIVE' ? 'ok' : 'bad'}`}>
                    {m.status === 'ACTIVE' ? 'Ativo' : 'Suspenso'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function MerchantForm({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ legalName: '', tradeName: '', cnpj: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<Merchant>('/admin/merchants', { method: 'POST', body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['merchants'] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = merchantSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  };
  return (
    <form className="card form" onSubmit={submit} noValidate>
      <h2>Novo estabelecimento</h2>
      <div className="grid-3">
        <Field label="Razão social" error={errors.legalName}>
          <input
            name="legalName"
            value={form.legalName}
            onChange={(e) => setForm({ ...form, legalName: e.target.value })}
          />
        </Field>
        <Field label="Nome fantasia" error={errors.tradeName}>
          <input
            name="tradeName"
            value={form.tradeName}
            onChange={(e) => setForm({ ...form, tradeName: e.target.value })}
          />
        </Field>
        <Field label="CNPJ" error={errors.cnpj}>
          <input
            name="cnpj"
            inputMode="numeric"
            value={form.cnpj}
            onChange={(e) => setForm({ ...form, cnpj: e.target.value })}
          />
        </Field>
      </div>
      <ErrorBox error={create.error} />
      <div className="form-actions">
        <button type="button" className="link" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" disabled={create.isPending}>
          Salvar
        </button>
      </div>
    </form>
  );
}
