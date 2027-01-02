import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.tsx';

const authState = vi.hoisted(() => ({
  user: { id: 'user-1', name: 'Student', email: 'student@example.com' } as
    | { id: string; name: string; email: string }
    | null,
  loading: false,
}));

vi.mock('./auth/AuthContext.tsx', () => ({
  useAuth: () => authState,
}));
vi.mock('./components/UpdatePrompt.tsx', () => ({ default: () => null }));
vi.mock('./pages/ChatPage.tsx', () => ({ ChatPage: () => <main>Chat page</main> }));
vi.mock('./pages/LoginPage.tsx', () => ({ LoginPage: () => <main>Login page</main> }));
vi.mock('./pages/RegisterPage.tsx', () => ({ RegisterPage: () => <main>Register page</main> }));
vi.mock('./pages/SettingsPage.tsx', () => ({ SettingsPage: () => <main>Settings page</main> }));
vi.mock('./pages/FlashcardsPage.tsx', () => ({ FlashcardsPage: () => <main>Flashcards page</main> }));
vi.mock('./pages/ReviewPage.tsx', () => ({ ReviewPage: () => <main>Review page</main> }));

describe('flashcard route protection', () => {
  beforeEach(() => {
    authState.loading = false;
    authState.user = { id: 'user-1', name: 'Student', email: 'student@example.com' };
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState({}, '', '/');
  });

  it.each([
    ['/flashcards', 'Flashcards page'],
    ['/review', 'Review page'],
  ])('allows authenticated users to open %s', async (path, page) => {
    window.history.replaceState({}, '', path);
    render(<App />);
    expect(await screen.findByText(page)).toBeInTheDocument();
  });

  it.each(['/flashcards', '/review'])('redirects anonymous users from %s to login', (path) => {
    authState.user = null;
    window.history.replaceState({}, '', path);
    render(<App />);
    expect(screen.getByText('Login page')).toBeInTheDocument();
  });
});
