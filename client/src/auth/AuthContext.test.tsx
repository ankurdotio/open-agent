import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext.tsx';
import { request, setAccessToken, setUnauthorizedHandler } from '../api/client.ts';

vi.mock('../api/client.ts', () => ({
  request: vi.fn(),
  setAccessToken: vi.fn(),
  setUnauthorizedHandler: vi.fn(),
}));

function Probe() {
  const { user, loading } = useAuth();
  if (loading) return <p>Loading</p>;
  return <p>{user?.email ?? 'Signed out'}</p>;
}

describe('AuthProvider deletion retry recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('restores user and expired access token after refresh instead of refreshing the cookie', async () => {
    sessionStorage.setItem(
      'quietchat-deletion-retry',
      JSON.stringify({
        accessToken: 'expired',
        user: {
          id: 'user-id',
          name: 'Student',
          email: 'student@example.com',
          hasPassword: false,
        },
      }),
    );

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    expect(await screen.findByText('student@example.com')).toBeInTheDocument();
    expect(setAccessToken).toHaveBeenCalledWith('expired');
    expect(request).not.toHaveBeenCalled();
    expect(setUnauthorizedHandler).toHaveBeenCalled();
  });
});
