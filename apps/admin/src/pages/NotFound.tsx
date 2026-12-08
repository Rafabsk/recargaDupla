import { Link } from 'react-router';

export function NotFound() {
  return (
    <section>
      <h1>Página não encontrada</h1>
      <p>
        <Link to="/">Voltar ao monitoramento</Link>
      </p>
    </section>
  );
}
