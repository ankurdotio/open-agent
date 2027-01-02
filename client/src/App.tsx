import { BrowserRouter, Navigate, Route, Routes, useMatch } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.tsx';
import { ChatPage } from './pages/ChatPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';
import NotFoundPage from './pages/NotFoundPage.tsx';
import { PromptsPage } from './pages/PromptsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import UpdatePrompt from './components/UpdatePrompt.tsx';
import { useState } from 'react';
import { ImportPage } from './pages/ImportPage.tsx';
import { UsagePage } from './pages/UsagePage.tsx';
import { SharedChatPage } from './pages/SharedChatPage.tsx';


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
        <Route path="/import" element={<ProtectedImport />} />
        <Route path="/usage" element={<ProtectedUsage />} />
        <Route path="/prompts" element={<ProtectedPrompts />} />
        <Route path="/share/:shareId" element={<SharedChatPage />} />
        <Route path="/" element={<Navigate to="/chats" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
