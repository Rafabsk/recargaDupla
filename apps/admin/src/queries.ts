import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Merchant, SessionDetails, SessionView, StationView, UserView } from './types';

// O WebSocket invalida estas consultas a cada mudança; o intervalo é só uma
// rede de segurança caso a conexão ao vivo caia.
const SAFETY_REFETCH_MS = 30_000;

export function useStations() {
  return useQuery({
    queryKey: ['stations'],
    queryFn: () => api<StationView[]>('/admin/stations'),
    refetchInterval: SAFETY_REFETCH_MS,
  });
}

export function useStation(id: string) {
  return useQuery({
    queryKey: ['stations', id],
    queryFn: () => api<StationView>(`/admin/stations/${id}`),
    refetchInterval: SAFETY_REFETCH_MS,
  });
}

export function useSessions(params: { state?: string; stationId?: string; limit?: number }) {
  const qs = new URLSearchParams();
  if (params.state) qs.set('state', params.state);
  if (params.stationId) qs.set('stationId', params.stationId);
  qs.set('limit', String(params.limit ?? 50));
  return useQuery({
    queryKey: ['sessions', 'list', params],
    queryFn: () => api<SessionView[]>(`/admin/sessions?${qs.toString()}`),
    refetchInterval: SAFETY_REFETCH_MS,
  });
}

export function useSession(id: string) {
  return useQuery({
    queryKey: ['sessions', id],
    queryFn: () => api<SessionDetails>(`/admin/sessions/${id}`),
    refetchInterval: SAFETY_REFETCH_MS,
  });
}

export function useMerchants() {
  return useQuery({ queryKey: ['merchants'], queryFn: () => api<Merchant[]>('/admin/merchants') });
}

export function useMerchant(id: string | null) {
  return useQuery({
    queryKey: ['merchants', id],
    queryFn: () => api<Merchant>(`/admin/merchants/${id}`),
    enabled: !!id,
  });
}

export function useUsers() {
  return useQuery({ queryKey: ['users'], queryFn: () => api<UserView[]>('/admin/users') });
}

export function useUser(id: string) {
  return useQuery({ queryKey: ['users', id], queryFn: () => api<UserView>(`/admin/users/${id}`) });
}
