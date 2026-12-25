import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { request, setAccessToken, setUnauthorizedHandler } from '../api/client.ts';

export type User = { id: string; name: string; email: string; hasPassword: boolean };
type AuthValue = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};
type AuthResult = { user: User; accessToken: string };
const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    request<{ accessToken: string }>('/auth/refresh', { method: 'POST' }, false)
      .then(({ accessToken }) => {
        setAccessToken(accessToken);
        return request<{ user: User }>('/auth/me');
      })
      .then(({ user: current }) => setUser(current))
      .catch(() => {
        setAccessToken(null);
      })
      .finally(() => setLoading(false));
    return () => setUnauthorizedHandler(() => undefined);
  }, []);

  async function authenticate(path: '/auth/login' | '/auth/register', body: object): Promise<void> {
    const result = await request<AuthResult>(path, { method: 'POST', body: JSON.stringify(body) });
    setAccessToken(result.accessToken);
    setUser(result.user);
  }

  const value = useMemo<AuthValue>(
    () => ({
      user,
      loading,
      login: (email, password) => authenticate('/auth/login', { email, password }),
      register: (name, email, password) => authenticate('/auth/register', { name, email, password }),
      logout: async () => {
        try {
          await request('/auth/logout', { method: 'POST' });
        } finally {
          setAccessToken(null);
          setUser(null);
        }
      },
    }),
    [user, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
