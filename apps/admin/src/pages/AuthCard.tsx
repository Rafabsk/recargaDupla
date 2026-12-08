import type { ReactNode } from 'react';

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand">
          recarga<strong>Dupla</strong>
          <span>Painel</span>
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}
