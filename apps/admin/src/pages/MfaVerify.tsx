import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { backupCodeSchema, totpCodeSchema } from '@recargadupla/contracts';
import { authClient } from '../auth-client';
import { Field } from '../components/ui';
import { ME_KEY } from '../session';
import { AuthCard } from './AuthCard';

export function MfaVerify() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [useBackup, setUseBackup] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = (useBackup ? backupCodeSchema : totpCodeSchema).safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Código inválido');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code: parsed.data })
      : await authClient.twoFactor.verifyTotp({ code: parsed.data });
    setBusy(false);
    if (err) {
      setError(
        err.status === 429
          ? 'Muitas tentativas. Aguarde um minuto.'
          : err.status === 401
            ? 'A verificação expirou. Entre de novo.'
            : 'Código incorreto.',
      );
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ME_KEY });
    navigate('/', { replace: true });
  };

  return (
    <AuthCard title="Verificação em duas etapas">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <p>
          {useBackup
            ? 'Digite um dos códigos de recuperação que você guardou. Cada código vale uma vez.'
            : 'Digite o código de 6 dígitos do seu aplicativo autenticador.'}
        </p>
        <Field label={useBackup ? 'Código de recuperação' : 'Código'} error={error ?? undefined}>
          <input
            name="code"
            inputMode={useBackup ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoFocus
          />
        </Field>
        <button type="submit" disabled={busy}>
          {busy ? 'Verificando…' : 'Verificar'}
        </button>
      </form>
      <p className="small">
        <button
          type="button"
          className="link"
          onClick={() => {
            setUseBackup(!useBackup);
            setCode('');
            setError(null);
          }}
        >
          {useBackup ? 'Usar o aplicativo autenticador' : 'Usar um código de recuperação'}
        </button>
        {' · '}
        <Link to="/login">Voltar</Link>
      </p>
    </AuthCard>
  );
}
