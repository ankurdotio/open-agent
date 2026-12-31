import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
import { workboxOptions } from './src/pwa/workboxOptions.ts';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
    registerType: 'prompt',
    manifest: false,
    includeAssets: ['favicon.svg'],
    devOptions: {
      enabled: false,
    },
    workbox: workboxOptions,
  }),
  ],

  build: {
    rollupOptions: {
      output: {
        // Mermaid gets its own folder, so that workboxOptions can leave it out of the offline download.
        chunkFileNames: ({ moduleIds }) =>
          moduleIds.some((id) => /node_modules\/(@mermaid-js|mermaid)\//.test(id))
            ? 'assets/mermaid/[name]-[hash].js'
            : 'assets/[name]-[hash].js',
      },
    },
  },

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
