# Reviewing a classmate's PR

Within about 20 minutes of a PR opening, a bot comment asks one classmate from [`.github/reviewers.json`](.github/reviewers.json) to review it. It picks whoever has the fewest PRs waiting, and never the PR's author. You have 48 hours. If you haven't reviewed by then, the bot asks someone else.

You can't be added as a formal reviewer, so look for the `@your-name` mention in the PR comments and the `needs-peer-review` label.

## How to review

1. Open **Files changed**. Read the issue the PR closes.
2. Go through the checklist below.
3. Leave short, kind comments that explain why. Ask a question when you're unsure.
4. Approve the latest commit if it passes. The bot then adds `peer-approved` and the PR joins the maintainer's queue. Peer approvals don't merge anything.

## Checklist

- [ ] The PR has `Closes #N`, and the issue is assigned to its author.
- [ ] The diff only has what the issue asks for.
- [ ] No `.env`, keys, `dist/`, `build/` or `node_modules/` are committed.
- [ ] CI passes.
- [ ] Tests cover the change and don't call a real API, LLM or database.
- [ ] Tool PRs: one tool file, one test, one alphabetized line in `index.tools.ts`, a clear description, an example in every schema field, a 10 second `fetch` timeout, and `res.ok` is checked.
- [ ] Server PRs follow routes, validators, controller, DAO, model. Input is validated and other users' data returns 404.
- [ ] UI PRs use theme tokens, not raw colors, and controls are accessible by keyboard.
- [ ] You could explain the code to someone else.

See [AGENTS.md](AGENTS.md) for the full rules.

## For maintainers

- Add a student to `.github/reviewers.json` after they have a few merged PRs and give good review comments. An empty list turns assignment off.
- `reviewHours` (48) and `maxRounds` (3) are in the same file.
- Branch protection on `main`: require a pull request, require review from Code Owners (`* @ankurdotio`), and require the `ci` check. Student approvals do not count toward this, which is intended.
