import { createAuthClient } from 'better-auth/react';
import { twoFactorClient } from 'better-auth/client/plugins';
import { API_URL } from './api';

export const authClient = createAuthClient({
  baseURL: `${API_URL || window.location.origin}/api/auth`,
  fetchOptions: { credentials: 'include' },
  plugins: [twoFactorClient()],
});
