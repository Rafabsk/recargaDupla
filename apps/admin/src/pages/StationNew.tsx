import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CONNECTOR_TYPE_LABELS,
  CONNECTOR_TYPES,
  registerStationSchema,
  type ConnectorType,
} from '@recargadupla/contracts';
import { api } from '../api';
import { ErrorBox, Field, fieldErrors, PageHeader } from '../components/ui';
import { useMerchant, useMerchants } from '../queries';
import { useCan } from '../session';
import type { StationView } from '../types';

interface ConnectorRow {
  connectorId: string;
  connectorType: ConnectorType | '';
  maxPowerKw: string;
}

interface RegisterResult {
  station: StationView;
  password?: string;
  subscriptionCreated: boolean;
}

export function StationNew() {
  const canWrite = useCan('stations:write');
  const queryClient = useQueryClient();
  const merchants = useMerchants();
  const [merchantId, setMerchantId] = useState('');
  const merchant = useMerchant(merchantId || null);
  const [siteId, setSiteId] = useState('');
  const [ocppIdentity, setOcppIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [rows, setRows] = useState<ConnectorRow[]>([
    { connectorId: '1', connectorType: '', maxPowerKw: '' },
  ]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const register = useMutation({
    mutationFn: (body: unknown) =>
      api<RegisterResult>('/admin/stations', {
        method: 'POST',
        body: body as Record<string, unknown>,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['stations'] }),
  });

  if (!canWrite) return <Navigate to="/carregadores" replace />;

  if (register.data) {
    const { station, password: generated } = register.data;
    return (
      <section>
        <PageHeader title="Carregador cadastrado" />
        <div className="card">
          <p>
            <strong data-testid="registered-identity">{station.ocppIdentity}</strong> foi cadastrado
            no CitrineOS e no backend.
          </p>
          {generated ? (
            <div className="alert warn">
              <p>
                Senha OCPP gerada para o carregador (Basic Auth, perfil de segurança 1). Configure-a
                no carregador agora: <strong>ela não será mostrada de novo</strong>.
              </p>
              <code className="secret" data-testid="station-password">
                {generated}
              </code>
            </div>
          ) : (
            <p className="muted">A senha informada foi gravada no CitrineOS.</p>
          )}
          <p>
            <Link className="button" to={`/carregadores/${station.id}`}>
              Ver carregador e QR Codes
            </Link>
          </p>
        </div>
      </section>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input = {
      ocppIdentity: ocppIdentity.trim(),
      siteId,
      connectors: rows.map((r) => ({
        connectorId: Number(r.connectorId),
        connectorType: r.connectorType,
        maxPowerW: Math.round(Number(r.maxPowerKw.replace(',', '.')) * 1000),
      })),
      ...(password ? { password } : {}),
    };
    const parsed = registerStationSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    register.mutate(parsed.data);
  };

  const sites = merchant.data?.sites ?? [];
  return (
    <section>
      <PageHeader title="Cadastrar carregador" />
      <form className="card form" onSubmit={submit} noValidate>
        <div className="grid-2">
          <Field label="Estabelecimento">
            <select
              name="merchant"
              value={merchantId}
              onChange={(e) => {
                setMerchantId(e.target.value);
                setSiteId('');
              }}
            >
              <option value="">Selecione…</option>
              {merchants.data?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.tradeName}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Unidade" error={errors.siteId}>
            <select
              name="site"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              disabled={!merchantId}
            >
              <option value="">Selecione…</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.city}/{s.state}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {merchantId && merchant.data && sites.length === 0 ? (
          <p className="alert warn">
            Este estabelecimento ainda não tem unidade.{' '}
            <Link to={`/estabelecimentos/${merchantId}`}>Cadastrar unidade</Link>
          </p>
        ) : null}
        <div className="grid-2">
          <Field
            label="Identificador OCPP"
            error={errors.ocppIdentity}
            hint="O mesmo configurado no carregador (ChargeBoxIdentity), por exemplo CHARGER-001."
          >
            <input
              name="ocppIdentity"
              value={ocppIdentity}
              onChange={(e) => setOcppIdentity(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <Field
            label="Senha OCPP (opcional)"
            error={errors.password}
            hint="Deixe em branco para gerar uma senha forte."
          >
            <input
              name="stationPassword"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </div>
        <fieldset>
          <legend>Conectores</legend>
          {errors.connectors ? <p className="field-error">{errors.connectors}</p> : null}
          {rows.map((row, i) => (
            <div className="connector-row" key={i}>
              <Field label="Número" error={errors[`connectors.${i}.connectorId`]}>
                <input
                  name={`connectorId-${i}`}
                  inputMode="numeric"
                  value={row.connectorId}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, j) => (j === i ? { ...r, connectorId: e.target.value } : r)),
                    )
                  }
                />
              </Field>
              <Field label="Tipo" error={errors[`connectors.${i}.connectorType`]}>
                <select
                  name={`connectorType-${i}`}
                  value={row.connectorType}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, j) =>
                        j === i ? { ...r, connectorType: e.target.value as ConnectorType } : r,
                      ),
                    )
                  }
                >
                  <option value="">Selecione…</option>
                  {CONNECTOR_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {CONNECTOR_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Potência máxima (kW)" error={errors[`connectors.${i}.maxPowerW`]}>
                <input
                  name={`maxPowerKw-${i}`}
                  inputMode="decimal"
                  value={row.maxPowerKw}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, j) => (j === i ? { ...r, maxPowerKw: e.target.value } : r)),
                    )
                  }
                />
              </Field>
              {rows.length > 1 ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => setRows(rows.filter((_, j) => j !== i))}
                >
                  Remover
                </button>
              ) : null}
            </div>
          ))}
          {rows.length < 8 ? (
            <button
              type="button"
              className="secondary"
              onClick={() =>
                setRows([
                  ...rows,
                  { connectorId: String(rows.length + 1), connectorType: '', maxPowerKw: '' },
                ])
              }
            >
              Adicionar conector
            </button>
          ) : null}
        </fieldset>
        <ErrorBox error={register.error} />
        <div className="form-actions">
          <Link to="/carregadores">Cancelar</Link>
          <button type="submit" disabled={register.isPending}>
            {register.isPending ? 'Cadastrando no CitrineOS…' : 'Cadastrar'}
          </button>
        </div>
      </form>
    </section>
  );
}
