// Primeiro acesso: troca da senha temporária e cadastro do MFA (TOTP),
// obrigatórios para todo perfil de painel.
import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { changePasswordSchema, passwordSchema, totpCodeSchema } from '@recargadupla/contracts';
import { api } from '../api';
import { authClient } from '../auth-client';
import { ErrorBox, Field, fieldErrors, Loading } from '../components/ui';
import { ME_KEY, useMeQuery } from '../session';
import { AuthCard } from './AuthCard';

export function FirstAccess() {
  const { data: me, isPending } = useMeQuery();
  const [password, setPassword] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  if (isPending) return <Loading />;
  if (!me) return <Navigate to="/login" replace />;
  if (backupCodes) return <BackupCodes codes={backupCodes} />;
  if (!me.pendingSetup) return <Navigate to="/" replace />;
  if (me.pendingSetup === 'TROCA_DE_SENHA_OBRIGATORIA') {
    return <ChangePassword email={me.email} onDone={setPassword} />;
  }
  return <EnrollMfa knownPassword={password} onDone={setBackupCodes} />;
}

function ChangePassword({ email, onDone }: { email: string; onDone: (p: string) => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = changePasswordSchema.safeParse(form);
    const errs = parsed.success ? {} : fieldErrors(parsed.error.issues);
    if (form.newPassword !== form.confirm) errs.confirm = 'as senhas não conferem';
    if (
      form.newPassword &&
      form.newPassword.toLowerCase().includes(email.split('@')[0]!.toLowerCase())
    ) {
      errs.newPassword = 'a senha não pode conter o seu e-mail';
    }
    setErrors(errs);
    if (!parsed.success || Object.keys(errs).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await api('/me/password', {
        method: 'POST',
        body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
      });
      onDone(form.newPassword);
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Defina sua senha">
      <p>Por segurança, troque a senha temporária antes de usar o painel.</p>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field label="Senha temporária" error={errors.currentPassword}>
          <input
            type="password"
            name="currentPassword"
            autoComplete="current-password"
            value={form.currentPassword}
            onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
          />
        </Field>
        <Field label="Nova senha" error={errors.newPassword} hint="Pelo menos 12 caracteres.">
          <input
            type="password"
            name="newPassword"
            autoComplete="new-password"
            value={form.newPassword}
            onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
          />
        </Field>
        <Field label="Repita a nova senha" error={errors.confirm}>
          <input
            type="password"
            name="confirm"
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
        </Field>
        <ErrorBox error={error} />
        <button type="submit" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar senha'}
        </button>
      </form>
    </AuthCard>
  );
}

function EnrollMfa({
  knownPassword,
  onDone,
}: {
  knownPassword: string | null;
  onDone: (codes: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ uri: string; qr: string; codes: string[] } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async (pwd: string) => {
    setBusy(true);
    setError(null);
    const { data, error: err } = await authClient.twoFactor.enable({ password: pwd });
    setBusy(false);
    if (err || !data || !('totpURI' in data)) {
      setError(err?.status === 429 ? 'Muitas tentativas. Aguarde um minuto.' : 'Senha incorreta.');
      return;
    }
    const qr = await QRCode.toDataURL(data.totpURI, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 220,
    });
    setSetup({ uri: data.totpURI, qr, codes: data.backupCodes });
  };

  useEffect(() => {
    if (knownPassword && !setup) void start(knownPassword);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- roda uma vez, com a senha recém-definida
  }, [knownPassword]);

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = totpCodeSchema.safeParse(code);
    if (!parsed.success || !setup) {
      setError(parsed.error?.issues[0]?.message ?? 'Código inválido');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.twoFactor.verifyTotp({ code: parsed.data });
    setBusy(false);
    if (err) {
      setError(err.status === 429 ? 'Muitas tentativas. Aguarde um minuto.' : 'Código incorreto.');
      return;
    }
    onDone(setup.codes);
    await queryClient.invalidateQueries({ queryKey: ME_KEY });
  };

  if (!setup) {
    return (
      <AuthCard title="Ative a verificação em duas etapas">
        <p>
          O painel exige um aplicativo autenticador (Google Authenticator, Microsoft Authenticator,
          1Password e outros).
        </p>
        {knownPassword && busy ? (
          <Loading />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = passwordSchema.safeParse(password);
              if (!parsed.success) {
                setError('Informe a sua senha');
                return;
              }
              void start(parsed.data);
            }}
            noValidate
          >
            <Field label="Confirme sua senha" error={error ?? undefined}>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <button type="submit" disabled={busy}>
              Continuar
            </button>
          </form>
        )}
      </AuthCard>
    );
  }

  const secret = new URL(setup.uri).searchParams.get('secret') ?? '';
  return (
    <AuthCard title="Ative a verificação em duas etapas">
      <ol className="steps">
        <li>Abra o aplicativo autenticador e leia o QR Code.</li>
        <li>Digite o código de 6 dígitos que aparecer.</li>
      </ol>
      <div className="totp-qr">
        <img src={setup.qr} alt="QR Code para o aplicativo autenticador" width={220} height={220} />
        <details>
          <summary>Não consegue ler o QR Code?</summary>
          <p className="small">Digite esta chave no aplicativo:</p>
          <code className="secret" data-testid="totp-secret" data-uri={setup.uri}>
            {secret}
          </code>
        </details>
      </div>
      <form onSubmit={(e) => void verify(e)} noValidate>
        <Field label="Código" error={error ?? undefined}>
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoFocus
          />
        </Field>
        <button type="submit" disabled={busy}>
          {busy ? 'Verificando…' : 'Ativar'}
        </button>
      </form>
    </AuthCard>
  );
}

function BackupCodes({ codes }: { codes: string[] }) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState(false);
  return (
    <AuthCard title="Guarde seus códigos de recuperação">
      <p>
        Se perder o celular, use um destes códigos para entrar. Cada um vale uma vez. Eles não serão
        mostrados de novo.
      </p>
      <ul className="backup-codes" data-testid="backup-codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ul>
      <label className="checkbox">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        Guardei os códigos em um lugar seguro
      </label>
      <button type="button" disabled={!saved} onClick={() => navigate('/', { replace: true })}>
        Ir para o painel
      </button>
    </AuthCard>
  );
}
