# QuietChat client

The React/Vite client uses the server through Vite's `/api` proxy. Start MongoDB and the server with `docker compose up mongo server`, then run:

```sh
npm ci
npm run dev
```

Set `VITE_API_PROXY` to change the proxy target; it defaults to `http://localhost:3000`. Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` before submitting client changes.

Google sign-in uses the same `/api` proxy. Configure the OAuth client ID, secret, and callback URL on the server only; see [Google sign-in setup](../README.md#google-sign-in-setup).

In chat, **More actions** holds copy, export, print, appearance, account settings, keyboard shortcuts, and **Custom instructions**. Chat tools, web search, and response style are in the message composer.

Configure tool and web search keys on the server only; see [optional tool API keys](../README.md#optional-tool-api-keys).
