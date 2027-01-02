export const workboxOptions = {
  globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}'],
  // Mermaid is about 2.5 MB. Browsers load it with the first diagram, not with the app.
  globIgnores: ['assets/mermaid/**'],
  navigateFallbackDenylist: [/^\/api(?:\/|$)/],
  runtimeCaching: [
    {
      urlPattern: ({
        url,
        sameOrigin,
      }: {
        url: URL;
        sameOrigin: boolean;
      }) => sameOrigin && /^\/api(?:\/|$)/.test(url.pathname),
      handler: 'NetworkOnly' as const,
    },
  ],
};
