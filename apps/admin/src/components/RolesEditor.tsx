import { MERCHANT_ROLES, ROLE_LABELS, ROLES, type Role } from '@recargadupla/contracts';
import type { Merchant } from '../types';

export interface RoleRow {
  role: Role | '';
  merchantId: string;
}

/** Converte as linhas do formulário no corpo da API (merchantId só nos perfis de estabelecimento). */
export function toGrants(rows: RoleRow[]) {
  return rows.map((r) => ({
    role: r.role,
    merchantId: r.role && MERCHANT_ROLES.includes(r.role) ? r.merchantId || undefined : null,
  }));
}

export function RolesEditor({
  rows,
  onChange,
  merchants,
  errors,
}: {
  rows: RoleRow[];
  onChange: (rows: RoleRow[]) => void;
  merchants: Merchant[];
  errors: Record<string, string>;
}) {
  const update = (i: number, patch: Partial<RoleRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset>
      <legend>Perfis</legend>
      {errors.roles ? <p className="field-error">{errors.roles}</p> : null}
      {rows.map((row, i) => {
        const merchantRole = row.role !== '' && MERCHANT_ROLES.includes(row.role);
        return (
          <div className="role-row" key={i}>
            <select
              aria-label="Perfil"
              name={`role-${i}`}
              value={row.role}
              onChange={(e) => update(i, { role: e.target.value as Role })}
            >
              <option value="">Selecione o perfil…</option>
              {ROLES.filter((r) => r !== 'DRIVER').map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            {merchantRole ? (
              <select
                aria-label="Estabelecimento"
                name={`roleMerchant-${i}`}
                value={row.merchantId}
                onChange={(e) => update(i, { merchantId: e.target.value })}
              >
                <option value="">Estabelecimento…</option>
                {merchants.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.tradeName}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              className="link"
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
            >
              Remover
            </button>
            {errors[`roles.${i}.role`] || errors[`roles.${i}.merchantId`] ? (
              <span className="field-error">
                {errors[`roles.${i}.role`] ??
                  (merchantRole ? 'escolha o estabelecimento' : errors[`roles.${i}.merchantId`])}
              </span>
            ) : null}
          </div>
        );
      })}
      <button
        type="button"
        className="secondary"
        onClick={() => onChange([...rows, { role: '', merchantId: '' }])}
      >
        Adicionar perfil
      </button>
    </fieldset>
  );
}

export function roleText(
  roles: { role: Role; merchantId: string | null }[],
  merchants: Merchant[],
): string {
  return roles
    .map((r) => {
      const m = r.merchantId ? merchants.find((x) => x.id === r.merchantId) : null;
      return m ? `${ROLE_LABELS[r.role]} (${m.tradeName})` : ROLE_LABELS[r.role];
    })
    .join(', ');
}
