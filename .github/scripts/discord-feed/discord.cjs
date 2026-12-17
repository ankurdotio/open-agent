'use strict';

// Posts one message to the Discord webhook. Without a webhook it logs and does nothing,
// so forks and a repo without the secret never fail.
const MAX_RETRY_SECONDS = 300;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function postToDiscord(payload, {
  webhookUrl = process.env.DISCORD_WEBHOOK_URL,
  core = console,
  fetchImpl = fetch,
  wait = sleep,
} = {}) {
  if (!webhookUrl) {
    (core.notice || core.log)('DISCORD_WEBHOOK_URL is not set, so nothing was posted.');
    return false;
  }
  // wait=true makes Discord reply only after the message is saved.
  const url = new URL(webhookUrl);
  url.searchParams.set('wait', 'true');
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const res = await fetchImpl(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return true;
    if (res.status === 429 && attempt === 1) {
      const body = await res.json().catch(() => ({}));
      const retryAfter = Number(body.retry_after) || 2;
      if (retryAfter > MAX_RETRY_SECONDS) throw new Error(`Discord asked to wait ${retryAfter}s before posting again.`);
      await wait(Math.ceil(retryAfter * 1000));
      continue;
    }
    throw new Error(`Discord webhook returned ${res.status}. Check the DISCORD_WEBHOOK_URL secret.`);
  }
  return false;
}

async function listMergedPulls(github, context) {
  const { owner, repo } = context.repo;
  const pulls = await github.paginate(github.rest.pulls.list, { owner, repo, state: 'closed', per_page: 100 });
  return pulls.filter((pull) => pull.merged_at);
}

module.exports = { listMergedPulls, postToDiscord };
