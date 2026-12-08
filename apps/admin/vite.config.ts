import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

// Em desenvolvimento (e no preview usado pelos testes de ponta a ponta) o Vite
// repassa as chamadas para a API local: painel e API ficam na mesma origem.
// Em produção o painel chama a API em VITE_API_URL (ver docs/adr/0008).
const target = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';
const proxy: Record<string, ProxyOptions> = {
  '^/api/': { target },
  '^/admin/': { target },
  '^/me($|/)': { target },
  '^/public/': { target },
  '^/ws$': { target, ws: true },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 5173, strictPort: true, proxy },
  build: { sourcemap: true, chunkSizeWarningLimit: 700 },
});
