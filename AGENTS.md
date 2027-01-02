# Agent instructions

These instructions apply to every AI coding agent and reviewer working in this repository.

## Project

QuietChat is a TypeScript/Express 5 and MongoDB chat app. React 19/Vite is the client. A LangChain agent streams replies and tool events over SSE. Students contribute through claimed issues and reviewed PRs. Keep examples small, readable, and beginner-friendly.

## Engineering rules

- Use strict TypeScript, ESM, and `.js` suffixes on relative server imports. Do not use `any`.
- Preserve the server flow: routes → validators → controller → DAO → model. Controllers and DAOs are classes; controllers use arrow-function handlers and inject dependencies. Only DAOs query Mongoose models.
- Validate body, params, and query input with express-validator. Read sanitized values with `matchedData(req)`.
- Keep API JSON responses in the shared success/error envelope and write responses through the shared helpers. Return 404 for another user's resources.
- Read required environment variables only in `server/src/config/env.ts`; never add real secrets. Optional tool keys are read inside their tool and must not prevent startup.
- Tests must not call a real LLM, external API, or database. Mock `fetch`; use the fake chat model and mongodb-memory-server helpers.
- Do not add dependencies unless the issue allows them. Do not commit `.env`, keys, `dist/`, `build/`, or `node_modules/`.
- Keep tools to one file plus one alphabetized registry line and follow [Adding a tool](#adding-a-tool).
- Follow UI tokens in `client/src/styles/theme.css`: solid colors, generous spacing, accessible controls, and light/dark themes. Do not add raw palette classes or hex values to components.
- Run typecheck, lint, tests, and build for every changed package.

## Chart blocks

Use fenced `chart` blocks with JSON shaped as `{"type":"bar|line|pie","title":"...","labels":["..."],"series":[{"name":"...","values":[...]}]}`. Each series has one value per label; pie charts have one nonnegative series. Only chart values grounded in the conversation or tool results are allowed; never invent numbers.

## Docker

- `compose.yaml` is shared; `compose.override.yaml` is development-only and auto-loaded by plain `docker compose up`; `compose.prod.yaml` is production-only and is selected explicitly with `-f`.
- Keep ports, bind mounts, commands, build targets, and restart policies out of `compose.yaml`; Compose merges lists across files.
- Every bind-mounted Node service must also mount an anonymous `/app/node_modules` volume.
- Dockerfiles use a `deps` stage and copy package manifests and lockfiles before application source.

## Adding a tool

These rules apply to every file in `server/src/tools/`.

1. Add one camelCase file in `server/src/tools/`. Default-export `tool()` from `langchain`.
2. Add one alphabetized line to `index.tools.ts`. The export name must match the file name.
3. Use a unique `snake_case` tool name with at most 64 characters.
4. Write a description of at least 20 characters explaining what the tool does and when to use it.
5. Define `schema` with `z.object`. Add `.describe()` and an example to every field.
6. Return a short string containing only what the model needs, not a raw API response.
7. Throw `Error` with a clear message on failure. Do not catch and hide errors.
8. For network calls, use `fetch` with `AbortSignal.timeout(10_000)` and check `res.ok`.
9. Prefer APIs without keys. Read a required key from `process.env` inside the tool, throw clearly if it is missing, and add an empty entry to `.env.example`. The server must start without the optional key.
10. Add `<fileName>.test.ts` beside the tool. Call `.invoke()` and mock `fetch`.
11. Do not edit other files, add dependencies unless the issue allows them, write to disk, run shell commands from a tool, or call an LLM inside a tool.

## Reviewing pull requests

Check these items in order:

1. Scope: the diff contains only what the linked issue asks for.
2. The PR contains `Closes #N`, and the issue is assigned to the PR author.
3. No secrets, `.env`, build output, or dependencies are committed.
4. Tool PRs follow all tool rules.
5. Backend PRs follow the route → validator → controller → DAO → model flow, use classes for DAOs/controllers, and follow validation, response, and security rules.
6. UI PRs follow the B12 theme-token and accessibility rules above.
7. Tests cover the change and make no real network or LLM calls.

Write short, specific, kind comments that explain why a change is needed. Contributors are learning; ask questions when a concern is uncertain.
