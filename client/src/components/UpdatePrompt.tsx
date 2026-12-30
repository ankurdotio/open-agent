import { useEffect, useState } from 'react';
import { registerServiceWorker } from '../pwa/registerSW';

interface UpdatePromptProps {
  isChatActive?: boolean;
}

export default function UpdatePrompt({
  isChatActive = false,
}: UpdatePromptProps) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [updateSW, setUpdateSW] = useState<
    ((reloadPage?: boolean) => Promise<void>) | null
  >(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    const update = registerServiceWorker({
      onNeedRefresh() {
        setNeedRefresh(true);
      },

      onOfflineReady() {
        setOfflineReady(true);
      },
    });

    setUpdateSW(() => update);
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

  if (!needRefresh && !offlineReady) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md"
    >
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-lg dark:border-gray-700 dark:bg-gray-900">
        {needRefresh ? (
          <>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400">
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
                <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  Update available
                </h3>

                <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                  A new version of QuietChat is ready.
                </p>
              </div>

              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Dismiss update notification"
                className="text-gray-400 transition hover:text-gray-700 dark:hover:text-gray-200"
              >
                ✕
              </button>
            </div>

            {isChatActive && (
              <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
                Finish your active chat before updating.
              </p>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={handleDismiss}
                className="rounded-lg px-4 py-2 text-sm font-medium text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                Later
              </button>

              <button
                type="button"
                onClick={handleUpdate}
                disabled={isChatActive || updating || !updateSW}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {updating ? 'Updating...' : 'Update now'}
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-gray-700 dark:text-gray-300">
              QuietChat is ready to work offline.
            </p>

            <button
              type="button"
              onClick={handleDismiss}
              className="text-sm font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
            >
              Got it
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
