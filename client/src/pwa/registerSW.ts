/// <reference types="vite-plugin-pwa/client" />
import { registerSW } from 'virtual:pwa-register';

interface RegisterSWOptions {
  onNeedRefresh: () => void;
  onOfflineReady: () => void;
  onRegistered?: (registration: ServiceWorkerRegistration | undefined) => void;
}

export function registerServiceWorker({
  onNeedRefresh,
  onOfflineReady,
  onRegistered,
}: RegisterSWOptions) {
  const updateSW = registerSW({
    immediate: true,

    onNeedRefresh,

    onOfflineReady,

    onRegistered,

    onRegisterError(error) {
      console.error('Service worker registration failed:', error);
    },
  });

  return updateSW;
}
