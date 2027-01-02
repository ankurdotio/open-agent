import { BrowserRouter, Navigate, Route, Routes, useMatch } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.tsx';
import { ChatPage } from './pages/ChatPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';
import NotFoundPage from './pages/NotFoundPage.tsx';
import { PromptsPage } from './pages/PromptsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import UpdatePrompt from './components/UpdatePrompt.tsx';
import { lazy, Suspense, useState } from 'react';
import { AsyncLoadBoundary } from './components/AsyncLoadBoundary.tsx';
import { ImportPage } from './pages/ImportPage.tsx';
import { UsagePage } from './pages/UsagePage.tsx';

const FlashcardsPage = lazy(() =>
  import('./pages/FlashcardsPage.tsx').then(({ FlashcardsPage: page }) => ({ default: page })),
);
const ReviewPage = lazy(() =>
  import('./pages/ReviewPage.tsx').then(({ ReviewPage: page }) => ({ default: page })),
);

interface ProtectedChatProps {
  onChatActivityChange: (active: boolean) => void;
}

function ProtectedChat({
  onChatActivityChange,
}: ProtectedChatProps) {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user ? <ChatPage onChatActivityChange={onChatActivityChange } /> : <Navigate to="/login" replace />;
}

function ProtectedSettings() {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user ? <SettingsPage /> : <Navigate to="/login" replace />;
}

function ProtectedFlashcards() {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user
    ? (
      <AsyncLoadBoundary label="flashcards page">
        <Suspense fallback={<main role="status" aria-live="polite" className="grid min-h-screen place-items-center text-muted">Loading flashcards…</main>}>
          <FlashcardsPage />
        </Suspense>
      </AsyncLoadBoundary>
    )
    : <Navigate to="/login" replace />;
}

function ProtectedReview() {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user
    ? (
      <AsyncLoadBoundary label="review page">
        <Suspense fallback={<main role="status" aria-live="polite" className="grid min-h-screen place-items-center text-muted">Loading review…</main>}>
          <ReviewPage />
        </Suspense>
      </AsyncLoadBoundary>
    )
    : <Navigate to="/login" replace />;
}

function ProtectedPrompts() {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user ? <PromptsPage /> : <Navigate to="/login" replace />;
}

function AppUpdates({ isChatActive }: { isChatActive: boolean }) {
  const { user, loading } = useAuth();
  const chat = useMatch('/chats/*');
  return <UpdatePrompt isChatActive={isChatActive} hasOfflineBanner={Boolean(chat && user && !loading)} />;
}

function ProtectedImport() {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user ? <ImportPage /> : <Navigate to="/login" replace />;
}

function ProtectedUsage() {
  const { user, loading } = useAuth();

  if (loading) {
    return <main className="grid min-h-screen place-items-center text-muted">Loading...</main>;
  }

  return user ? <UsagePage /> : <Navigate to="/login" replace />;
}

export default function App() {
  const [isChatActive, setIsChatActive] = useState(false);
  return (
    <BrowserRouter>
      <AppUpdates isChatActive={isChatActive} />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/chats" element={<ProtectedChat onChatActivityChange={setIsChatActive} />} />
        <Route path="/chats/:chatId" element={<ProtectedChat onChatActivityChange={setIsChatActive} />} />
        <Route path="/settings" element={<ProtectedSettings />} />
        <Route path="/flashcards" element={<ProtectedFlashcards />} />
        <Route path="/review" element={<ProtectedReview />} />
        <Route path="/import" element={<ProtectedImport />} />
        <Route path="/usage" element={<ProtectedUsage />} />
        <Route path="/prompts" element={<ProtectedPrompts />} />
        <Route path="/" element={<Navigate to="/chats" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
