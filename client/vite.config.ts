import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
    // Show an update prompt instead of automatically reloading.
    registerType: 'prompt',
    // We already created our own public/manifest.webmanifest.
    manifest: false,

    // Reuse the existing SVG favicon.
    includeAssets: ['favicon.svg'],
    
    devOptions: {
      enabled: false,
    },

    // Generate the service worker and precache static assets.
    workbox: {
      globPatterns: [
        '**/*.{js,css,html,ico,png,svg,webp,woff2}',
      ],

      // Never serve the SPA fallback for API requests.
      navigateFallbackDenylist: [
        /^\/api(?:\/|$)/,
      ],
    },
  }),
  ],

  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': process.env.VITE_API_PROXY ?? 'http://localhost:3000',
    },
  },
  test: {
    environment: 'jsdom',
    environmentOptions: {
      jsdom: { url: 'http://localhost' },
    },
    setupFiles: './src/test/setup.ts',
    exclude: ['dist/**', 'node_modules/**'],
  },
});
