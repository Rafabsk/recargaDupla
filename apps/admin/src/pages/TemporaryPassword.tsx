export function TemporaryPassword({ email, password }: { email: string; password: string }) {
  return (
    <div className="alert warn">
      <p>
        Senha temporária de <strong>{email}</strong>. Entregue por um canal seguro: ela não será
        mostrada de novo. No primeiro acesso a pessoa troca a senha e ativa a verificação em duas
        etapas.
      </p>
      <code className="secret" data-testid="temporary-password">
        {password}
      </code>
    </div>
  );
}
