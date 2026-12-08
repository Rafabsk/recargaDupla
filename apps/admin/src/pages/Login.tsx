import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { signInSchema } from '@recargadupla/contracts';
import { authClient } from '../auth-client';
import { Field, fieldErrors, Loading } from '../components/ui';
import { ME_KEY, useMeQuery } from '../session';
import { AuthCard } from './AuthCard';

export function Login() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: me, isPending } = useMeQuery();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (isPending) return <Loading />;
  if (me) return <Navigate to={me.pendingSetup ? '/primeiro-acesso' : '/'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const parsed = signInSchema.safeParse({ email: email.trim(), password });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setBusy(true);
    const { data, error } = await authClient.signIn.email(parsed.data);
    setBusy(false);
    if (error) {
      setMessage(
        error.status === 429
          ? 'Muitas tentativas. Aguarde um minuto e tente de novo.'
          : 'E-mail ou senha incorretos, ou acesso desativado.',
      );
      return;
    }
    if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
      navigate('/verificacao');
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ME_KEY });
    navigate('/', { replace: true });
  };

  return (
    <AuthCard title="Entrar">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field label="E-mail" error={errors.email}>
          <input
            type="email"
            name="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
        </Field>
        <Field label="Senha" error={errors.password}>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {message ? (
          <div className="alert error" role="alert">
            {message}
          </div>
        ) : null}
        <button type="submit" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
      <p className="muted small">
        Contas são criadas por um administrador da plataforma. Esqueceu a senha? Peça uma senha
        temporária nova ao administrador.
      </p>
    </AuthCard>
  );
}
