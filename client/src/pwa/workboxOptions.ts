export const workboxOptions = {
  globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}'],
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
