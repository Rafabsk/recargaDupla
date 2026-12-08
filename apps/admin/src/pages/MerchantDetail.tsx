import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { siteSchema, UFS } from '@recargadupla/contracts';
import { api } from '../api';
import { ErrorBox, Field, fieldErrors, Loading, PageHeader } from '../components/ui';
import { fmtCep, fmtCnpj } from '../format';
import { useMerchant } from '../queries';
import { useCan } from '../session';
import type { Merchant, Site } from '../types';

export function MerchantDetail() {
  const { id = '' } = useParams();
  const { data: m, isPending, error } = useMerchant(id);
  const canWrite = useCan('merchants:write');
  const queryClient = useQueryClient();
  const [addingSite, setAddingSite] = useState(false);
  const toggle = useMutation({
    mutationFn: (status: 'ACTIVE' | 'SUSPENDED') =>
      api<Merchant>(`/admin/merchants/${id}`, { method: 'PATCH', body: { status } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['merchants'] }),
  });

  if (isPending) return <Loading />;
  if (error || !m) return <ErrorBox error={error} />;

  return (
    <section>
      <PageHeader
        title={m.tradeName}
        actions={
          canWrite ? (
            <button
              type="button"
              className={m.status === 'ACTIVE' ? 'danger' : 'secondary'}
              disabled={toggle.isPending}
              onClick={() => {
                const next = m.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                if (
                  next === 'ACTIVE' ||
                  window.confirm(
                    'Suspender o estabelecimento? Os QR Codes dele deixam de aceitar recargas.',
                  )
                ) {
                  toggle.mutate(next);
                }
              }}
            >
              {m.status === 'ACTIVE' ? 'Suspender' : 'Reativar'}
            </button>
          ) : null
        }
      />
      <ErrorBox error={toggle.error} />
      <div className="card">
        <dl className="details">
          <dt>Razão social</dt>
          <dd>{m.legalName}</dd>
          <dt>CNPJ</dt>
          <dd>{fmtCnpj(m.cnpj)}</dd>
          <dt>Situação</dt>
          <dd>
            <span className={`badge ${m.status === 'ACTIVE' ? 'ok' : 'bad'}`}>
              {m.status === 'ACTIVE' ? 'Ativo' : 'Suspenso'}
            </span>
          </dd>
        </dl>
      </div>
      <PageHeader
        title="Unidades"
        actions={
          canWrite && !addingSite ? (
            <button type="button" onClick={() => setAddingSite(true)}>
              Nova unidade
            </button>
          ) : null
        }
      />
      {addingSite ? <SiteForm merchantId={m.id} onClose={() => setAddingSite(false)} /> : null}
      <table>
        <thead>
          <tr>
            <th>Unidade</th>
            <th>Endereço</th>
            <th>Cidade/UF</th>
            <th>CEP</th>
          </tr>
        </thead>
        <tbody>
          {(m.sites ?? []).length === 0 ? (
            <tr>
              <td colSpan={4} className="muted">
                Nenhuma unidade cadastrada.
              </td>
            </tr>
          ) : null}
          {(m.sites ?? []).map((s: Site) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>
                {s.street}, {s.number}
                {s.complement ? ` - ${s.complement}` : ''} · {s.district}
              </td>
              <td>
                {s.city}/{s.state}
              </td>
              <td>{fmtCep(s.postalCode)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const EMPTY_SITE = {
  name: '',
  street: '',
  number: '',
  complement: '',
  district: '',
  city: '',
  state: '',
  postalCode: '',
};

function SiteForm({ merchantId, onClose }: { merchantId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_SITE);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<Site>(`/admin/merchants/${merchantId}/sites`, { method: 'POST', body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['merchants'] });
      onClose();
    },
  });
  const set = (k: keyof typeof EMPTY_SITE) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = siteSchema.safeParse({ ...form, complement: form.complement || null });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  };
  return (
    <form className="card form" onSubmit={submit} noValidate>
      <h2>Nova unidade</h2>
      <div className="grid-3">
        <Field label="Nome da unidade" error={errors.name}>
          <input name="name" value={form.name} onChange={set('name')} />
        </Field>
        <Field label="CEP" error={errors.postalCode}>
          <input
            name="postalCode"
            inputMode="numeric"
            value={form.postalCode}
            onChange={set('postalCode')}
          />
        </Field>
        <Field label="Logradouro" error={errors.street}>
          <input name="street" value={form.street} onChange={set('street')} />
        </Field>
        <Field label="Número" error={errors.number}>
          <input name="number" value={form.number} onChange={set('number')} />
        </Field>
        <Field label="Complemento" error={errors.complement}>
          <input name="complement" value={form.complement} onChange={set('complement')} />
        </Field>
        <Field label="Bairro" error={errors.district}>
          <input name="district" value={form.district} onChange={set('district')} />
        </Field>
        <Field label="Cidade" error={errors.city}>
          <input name="city" value={form.city} onChange={set('city')} />
        </Field>
        <Field label="UF" error={errors.state}>
          <select name="state" value={form.state} onChange={set('state')}>
            <option value="">Selecione…</option>
            {UFS.map((uf) => (
              <option key={uf} value={uf}>
                {uf}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorBox error={create.error} />
      <div className="form-actions">
        <button type="button" className="link" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" disabled={create.isPending}>
          Salvar unidade
        </button>
      </div>
    </form>
  );
}
