import { BrowserRouter, Navigate, Route, Routes, useMatch } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.tsx';
import { ChatPage } from './pages/ChatPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';
import { SavedMessagesPage } from './pages/SavedMessagesPage.tsx';
import NotFoundPage from './pages/NotFoundPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import UpdatePrompt from './components/UpdatePrompt.tsx';
import { useState } from 'react';

interface ProtectedChatProps {
  onChatActivityChange: (active: boolean) => void;
}

function ProtectedChat({ onChatActivityChange }: ProtectedChatProps) {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user ? <ChatPage onChatActivityChange={onChatActivityChange} /> : <Navigate to="/login" replace />;
}

function ProtectedSettings() {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user ? <SettingsPage /> : <Navigate to="/login" replace />;
}

function AppUpdates({ isChatActive }: { isChatActive: boolean }) {
  const { user, loading } = useAuth();
  const chat = useMatch('/chats/*');
  return <UpdatePrompt isChatActive={isChatActive} hasOfflineBanner={Boolean(chat && user && !loading)} />;
}

function ProtectedSavedMessages() {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid min-h-screen place-items-center text-muted">Loading…</main>;
  return user ? <SavedMessagesPage /> : <Navigate to="/login" replace />;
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
        <Route path="/saved-messages" element={<ProtectedSavedMessages />} />
        <Route path="/chats/saved" element={<Navigate to="/saved-messages" replace />} />
        <Route path="/settings" element={<ProtectedSettings />} />
        <Route path="/" element={<Navigate to="/chats" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
