import { useEffect, useState } from 'react';
import { registerServiceWorker } from '../pwa/registerSW';

interface UpdatePromptProps {
  isChatActive?: boolean;
  hasOfflineBanner?: boolean;
}

export default function UpdatePrompt({
  isChatActive = false,
  hasOfflineBanner = false,
}: UpdatePromptProps) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [updateSW, setUpdateSW] = useState<
    ((reloadPage?: boolean) => Promise<void>) | null
  >(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const update = registerServiceWorker({
      onNeedRefresh() {
        setNeedRefresh(true);
      },

      onOfflineReady() {
        setOfflineReady(true);
      },
    });

    setUpdateSW(() => update);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleUpdate = async () => {
    if (!updateSW || isChatActive || updating) return;

    try {
      setUpdating(true);
      await updateSW(true);
    } catch (error) {
      console.error('Failed to update application:', error);
      setUpdating(false);
    }
  };

  const handleDismiss = () => {
    setNeedRefresh(false);
    setOfflineReady(false);
  };

  if (isOffline && hasOfflineBanner) return null;
  if (!needRefresh && !offlineReady && !isOffline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md"
    >
      <div className="rounded-xl border border-hover bg-surface p-4 shadow-lg">
        {isOffline && (
          <p className="mb-3 text-sm text-text">
            You’re offline. The app can open, but chats need an internet
            connection to load.
          </p>
        )}

        {needRefresh ? (
          <>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 7v5h-5" />
                  <path d="M4 17v-5h5" />
                  <path d="M5.6 9a7 7 0 0 1 11.6-2L20 12" />
                  <path d="M4 12l2.8 5a7 7 0 0 0 11.6-2" />
                </svg>
              </div>

              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-text">
                  Update available
                </h3>

                <p className="mt-1 text-sm text-muted">
                  A new version of QuietChat is ready.
                </p>
              </div>

              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Dismiss update notification"
                className="text-muted transition hover:text-text"
              >
                ✕
              </button>
            </div>

            {isChatActive && (
              <p className="mt-3 text-xs text-danger">
                Finish your active chat before updating.
              </p>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={handleDismiss}
                className="rounded-lg px-4 py-2 text-sm font-medium text-muted transition hover:bg-hover"
              >
                Later
              </button>

              <button
                type="button"
                onClick={handleUpdate}
                disabled={isChatActive || updating || !updateSW}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-text transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {updating ? 'Updating...' : 'Update now'}
              </button>
            </div>
          </>
        ) : offlineReady ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted">
              The app is cached for offline startup, but chats need an internet
              connection to load.
            </p>

            <button
              type="button"
              onClick={handleDismiss}
              className="text-sm font-medium text-accent hover:text-accent-hover"
            >
              Got it
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
