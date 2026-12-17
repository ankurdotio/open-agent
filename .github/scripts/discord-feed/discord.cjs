'use strict';

// Posts one message to the Discord webhook. Without a webhook it logs and does nothing,
// so forks and a repo without the secret never fail.
async function postToDiscord(payload, { webhookUrl = process.env.DISCORD_WEBHOOK_URL, core = console, fetchImpl = fetch } = {}) {
  if (!webhookUrl) {
    (core.notice || core.log)('DISCORD_WEBHOOK_URL is not set, so nothing was posted.');
    return false;
  }
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const res = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return true;
    if (res.status === 429 && attempt === 1) {
      const body = await res.json().catch(() => ({}));
      const waitSeconds = Math.min(Number(body.retry_after) || 2, 30);
      await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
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
