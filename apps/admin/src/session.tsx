import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Permission, Role } from '@recargadupla/contracts';
import { api, ApiError } from './api';

export interface Me {
  id: string;
  name: string;
  email: string;
  roles: { role: Role; merchantId: string | null }[];
  twoFactorEnabled: boolean;
  pendingSetup: 'TROCA_DE_SENHA_OBRIGATORIA' | 'MFA_OBRIGATORIO' | null;
  /** Escopo de cada permissão: todos os estabelecimentos ou só alguns. */
  permissions: Record<Permission, Scope>;
  environment: { appEnv: string; testNoPaymentEnabled: boolean };
}

export type Scope = { all: true } | { all: false; merchantIds: string[] };

export function hasPermission(me: Me, permission: Permission): boolean {
  const scope = me.permissions[permission];
  return !!scope && (scope.all || scope.merchantIds.length > 0);
}

export const ME_KEY = ['me'] as const;

/** Usuário logado; null quando não há sessão. */
export function useMeQuery() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await api<Me>('/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 30_000,
  });
}

const MeContext = createContext<Me | null>(null);

export function MeProvider({ me, children }: { me: Me; children: ReactNode }) {
  return <MeContext.Provider value={me}>{children}</MeContext.Provider>;
}

export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe fora de MeProvider');
  return me;
}

export function useCan(permission: Permission): boolean {
  return hasPermission(useMe(), permission);
}
