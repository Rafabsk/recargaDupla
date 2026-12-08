// Conexão com o WebSocket /ws. Cada aviso invalida as consultas afetadas;
// os dados vêm sempre da API REST (fonte da verdade).
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { LiveMessage } from '@recargadupla/contracts';
import { API_URL } from './api';

export type LiveStatus = 'conectando' | 'ao-vivo' | 'reconectando';

function wsUrl(): string {
  const base = new URL(API_URL || window.location.origin);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = '/ws';
  return base.toString();
}

export function useLiveUpdates(enabled: boolean): LiveStatus {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>('conectando');

  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const connect = () => {
      socket = new WebSocket(wsUrl());
      socket.onopen = () => {
        attempt = 0;
        setStatus('ao-vivo');
      };
      socket.onmessage = (ev) => {
        let msg: LiveMessage;
        try {
          msg = JSON.parse(String(ev.data)) as LiveMessage;
        } catch {
          return;
        }
        if (msg.type === 'hello' || msg.type === 'resync') {
          void queryClient.invalidateQueries({ queryKey: ['stations'] });
          void queryClient.invalidateQueries({ queryKey: ['sessions'] });
          return;
        }
        void queryClient.invalidateQueries({ queryKey: ['stations'] });
        if ('sessionId' in msg && msg.sessionId) {
          void queryClient.invalidateQueries({ queryKey: ['sessions'] });
        }
      };
      socket.onclose = (ev) => {
        if (closed) return;
        setStatus('reconectando');
        // 4401: sessão encerrada no servidor; relê /me para voltar ao login.
        if (ev.code === 4401) void queryClient.invalidateQueries({ queryKey: ['me'] });
        attempt += 1;
        const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
        timer = setTimeout(connect, delay);
      };
    };
    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      socket?.close(1000);
    };
  }, [enabled, queryClient]);

  return status;
}
