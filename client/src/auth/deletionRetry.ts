import type { User } from './AuthContext.tsx';

const DELETION_RETRY_KEY = 'quietchat-deletion-retry';

export type DeletionRetry = {
  accessToken: string;
  user: User;
};

function isUser(value: unknown): value is User {
  if (typeof value !== 'object' || value === null) return false;
  const user = value as Partial<User>;
  return (
    typeof user.id === 'string' &&
    typeof user.name === 'string' &&
    typeof user.email === 'string' &&
    typeof user.hasPassword === 'boolean'
  );
}

export function saveDeletionRetry(accessToken: string, user: User): void {
  sessionStorage.setItem(DELETION_RETRY_KEY, JSON.stringify({ accessToken, user }));
}

export function readDeletionRetry(): DeletionRetry | null {
  const stored = sessionStorage.getItem(DELETION_RETRY_KEY);
  if (!stored) return null;
  try {
    const value = JSON.parse(stored) as Partial<DeletionRetry>;
    if (typeof value.accessToken === 'string' && isUser(value.user)) {
      return { accessToken: value.accessToken, user: value.user };
    }
  } catch {
    sessionStorage.removeItem(DELETION_RETRY_KEY);
    return null;
  }
  sessionStorage.removeItem(DELETION_RETRY_KEY);
  return null;
}

export function clearDeletionRetry(): void {
  sessionStorage.removeItem(DELETION_RETRY_KEY);
}
