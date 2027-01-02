# Contributing to QuietChat

QuietChat is a small AI chat app. Students add tools and features through GitHub issues. Keep changes small so they are easy to review.

## The contribution path

1. Find an open issue with `status: available`. This label means the bot can assign it to you. Issues are released in waves: a new wave's issues appear first without `status: available` and can't be claimed until the wave opens at the time announced on Discord. Pick a `good first issue` if you haven't had a PR merged yet, and a `level: medium` issue after that.
2. Read the issue's acceptance criteria before you claim. A PR that doesn't meet them will be closed and the issue released. Then comment `/claim`. Wait for the bot to confirm the assignment before coding. You may have one active issue and 48 hours to open a PR.
3. Fork the repository, clone your fork, and add this repository as `upstream`. This keeps your work separate from the class repository.
4. Create a branch such as `issue-12-word-count`. Branches keep separate tasks easy to review.
5. Run the app and read the files named in the issue. Change only what the issue asks for.
   For local demo chats, run `npm run seed` from `server/`; it prints the demo login credentials.
   The command replaces only that demo account's data and refuses production or remote databases unless `--force-remote` is passed.
6. Run typecheck, lint, and tests in every changed package. Tests must not call a real API, LLM, or database.
7. Commit your changes, push your branch to your fork, and open a PR with `Closes #<issue-number>` in its description. This links your work to the claimed issue.
8. Reply to review comments and push fixes. A maintainer merges the PR after CI and review pass.

## Project rules

- Work on one claimed issue at a time. This gives everyone a fair chance to contribute.
- Open a PR within 48 hours of claiming. The bot releases claims that expire.
- Keep one issue per PR and stay within the issue's scope. Small PRs are easier to test.
- Do not add a dependency unless the issue allows it. Fewer dependencies mean fewer updates and security risks.
- Never commit `.env`, keys, `dist/`, `build/`, or `node_modules/`. These files may expose secrets or generated content.
- You may use AI, but you must understand and explain every line. You may be asked to discuss your PR on Discord.

## Levels and bot commands

- `good first issue` is only for students with no merged PRs in this repository. After your first PR is merged, move on to `level: medium`, so newer students get a turn.
- `level: medium` needs 1 merged PR.
- `level: hard` needs 2 merged PRs.
- `/claim` requests an available issue. The bot first checks that the issue is open, unclaimed and has `status: available`, then checks your active claims and cooldown. It counts your merged PRs only if the issue's level requires it.
- Claim notes are off by default. When enabled, describe what you'll build after `/claim` in the same comment. Write at least 30 characters, not counting the command or extra whitespace. For example: `/claim I'll add the tool file, register it in index.tools.ts, and test success and an error with a mocked fetch.` Editing a comment doesn't trigger the bot, so post a new comment if the bot asks for a note.
- `/unclaim` releases your own issue. A maintainer can release any claim.
- `/assign @login` is for maintainers and is used for approved proposals.
- The bot reminder at 36 hours means your 48-hour claim is nearing expiry. If no PR is opened by the deadline, the issue becomes available again.
- When a linked PR is in review, the claim timer pauses. If changes are requested, respond within 48 hours.

When a claim is refused, the bot replies with one of these messages:

| Situation                                                                | Bot reply                                                                                                                                                   |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The issue is closed                                                      | This issue is closed, so it can't be claimed.                                                                                                               |
| The issue is already claimed                                             | This issue is already claimed by @login. If it's released, it gets `status: available` again.                                                               |
| A claimed or in-review label is present but there's no assignee          | This issue is already claimed.                                                                                                                              |
| The wave hasn't opened                                                   | Claiming for this issue hasn't opened yet. Check Discord for the time.                                                                                      |
| Claim notes are on and the note is missing or shorter than 30 characters | Please say what you will build, in at least 30 characters after `/claim` in the same comment. Post a new comment like this: (followed by the example above) |
| You already hold an issue                                                | You already have an active claim: #N. Please finish or release it first.                                                                                    |
| You released this issue recently                                         | You can claim this issue again after (date and time in IST).                                                                                                |
| A `good first issue` when you already have a merged PR                   | Good first issues are for students who haven't had a PR merged yet. You have N merged, so try a `level: medium` issue.                                      |
| You need more merged PRs for this level                                  | This issue needs N merged pull requests; you have M. Try an issue labelled (the hardest level you can claim, e.g. `good first issue`).                      |

## Adding a tool

A tool is a small, focused function the agent can call. Follow the "Adding a tool" rules in [`AGENTS.md`](AGENTS.md#adding-a-tool). For example, a keyless word counter can be implemented in one file:

```ts
import { tool } from "langchain";
import { z } from "zod";

export default tool(
  async ({ text }) =>
    `Word count: ${text.trim().split(/\s+/).filter(Boolean).length}`,
  {
    name: "word_count",
    description:
      "Count the words in text when the user asks how many words it contains.",
    schema: z.object({
      text: z
        .string()
        .describe('Text to count. Example: "QuietChat helps students learn."'),
    }),
  },
);
```

Add a test next to the tool and one alphabetized export line in `server/src/tools/index.tools.ts`. Keep the tool's return value short and test it without network access.

### Tools that require an API key

- Prefer a keyless API when available. If a key is required, read it inside the tool and throw a clear error naming the missing environment variable. The server must still start without the key.
- Add an empty entry with a short comment to [`server/.env.example`](server/.env.example). Never commit a real key or put it in client configuration.
- Update the [optional tool API keys section](README.md#optional-tool-api-keys) in the same PR. Name the tool, link to where users can obtain a key, and show the exact variable name in the `server/.env` example using a placeholder.
- Mock `fetch` for tests and cover the missing-key error without using a real key.

## End-to-end tests

End-to-end tests run the real server and client in a Chromium browser. The test server uses an in-memory MongoDB and a fake model, so no API key or external network is needed.

Install the dependencies once (use the Node version from `.nvmrc`):

```sh
cd server && npm ci
cd ../client && npm ci
cd ../e2e && npm ci && npx playwright install chromium
```

Run all end-to-end tests with one command from `e2e/`:

```sh
cd e2e
npm test
```

`npm test` starts the test server on `http://127.0.0.1:3100` and the Vite client on `http://127.0.0.1:5174`, then runs the tests. Stop any dev servers using those ports first. The tests use Playwright roles and labels, give each test its own fresh user and browser context, and do not use fixed waits.

Useful debug commands from `e2e/`:

- `npm run test:headed` runs the tests in a visible browser.
- `npm run test:ui` opens Playwright's interactive UI mode.
- `npx playwright test --debug tests/chat.spec.ts` opens the inspector for one test file.
- `npm run report` opens the HTML report.

On failure, Playwright keeps screenshots, videos, and traces in `e2e/test-results/` and writes the HTML report to `e2e/playwright-report/`. The CI `e2e` job uploads both as an artifact when the tests fail.

The fake model lives only in `server/src/test/e2eServer.ts`, which is excluded from the production build and refuses to start when `NODE_ENV=production`. A normal prompt streams a short reply; include `[e2e-tool]` to trigger the calculator tool, or `[e2e-fail]` to test a failed reply. Add new browser scenarios under `e2e/tests/` and keep them independent of each other.

## Keep your fork current

Fetch updates from `upstream` and merge the default branch into your feature branch. This helps you catch conflicts early.

```sh
git fetch upstream
git merge upstream/main
```

## Resolve a tool-registry conflict

Several tool issues may touch `index.tools.ts`. Keep both imports and exports, with names in alphabetical order.

In GitHub's conflict editor, remove the `<<<<<<<`, `=======`, and `>>>>>>>` markers, keep both lines, then sort them alphabetically. On the command line, edit the file the same way, then run `git add server/src/tools/index.tools.ts` and commit the resolution.

## Review other PRs

Review at least two classmates' PRs each week. A second pair of eyes catches bugs and helps the author learn.

- Is the PR linked to one issue claimed by its author?
- Does it stay in the issue's scope?
- Do tests cover the behavior and avoid real network or LLM calls?
- Are errors clear, types safe, and secrets absent?
- For a tool, does it meet the tool rules and return only needed data?
- Does it pass CI and explain how it was tested?

Approve only the latest commit after checking it. A peer approval on the latest commit adds `peer-approved` and puts the PR in the maintainer's queue.

## Getting help

Ask a clear question in the project Discord or on the issue. Include what you tried and the exact error, but never include keys or other secrets.
