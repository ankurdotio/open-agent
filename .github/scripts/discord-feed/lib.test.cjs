'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('./config.cjs');
const {
  escapeMarkdown,
  isFirstMerge,
  isStudentMerge,
  leaderboardMessage,
  mergedMessage,
  mergesBetween,
  rankContributors,
  releaseMessage,
} = require('./lib.cjs');
const { postToDiscord } = require('./discord.cjs');
const runMerged = require('./merged.cjs');
const runLeaderboard = require('./leaderboard.cjs');

let nextNumber = 1;
function pull(login, mergedAt, overrides = {}) {
  return {
    number: nextNumber++,
    title: 'Add weather tool',
    html_url: 'https://github.com/o/r/pull/1',
    merged_at: mergedAt,
    user: { login, type: 'User', avatar_url: 'https://avatars.example/a.png' },
    ...overrides,
  };
}

const settings = (overrides = {}) => ({ ...config, ...overrides });

test('only merged student PRs count', () => {
  assert.equal(isStudentMerge(pull('asha', '2026-12-16T10:00:00Z')), true);
  assert.equal(isStudentMerge(pull('asha', null)), false);
  assert.equal(isStudentMerge(pull('ankurdotio', '2026-12-16T10:00:00Z')), false);
  assert.equal(isStudentMerge(pull('dependabot[bot]', '2026-12-16T10:00:00Z')), false);
  assert.equal(isStudentMerge(pull('Copilot', '2026-12-16T10:00:00Z', { user: { login: 'Copilot', type: 'Bot' } })), false);
});

test('first merge ignores later merges and other authors', () => {
  const first = pull('asha', '2026-12-10T10:00:00Z');
  const second = pull('Asha', '2026-12-12T10:00:00Z');
  const other = pull('ravi', '2026-12-01T10:00:00Z');
  const all = [first, second, other];
  assert.equal(isFirstMerge(first, all), true);
  assert.equal(isFirstMerge(second, all), false);
  assert.equal(isFirstMerge(other, all), true);
  const tieA = pull('tie', '2026-12-10T10:00:00Z');
  const tieB = pull('tie', '2026-12-10T10:00:00Z');
  assert.equal(isFirstMerge(tieA, [tieA, tieB]), true);
  assert.equal(isFirstMerge(tieB, [tieA, tieB]), false);
});

test('merged message names the student and never pings', () => {
  const payload = mergedMessage(pull('asha', '2026-12-16T10:00:00Z', { title: '@everyone add *bold* tool' }), { firstTime: true });
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  const [embed] = payload.embeds;
  assert.equal(embed.title, 'First contribution merged');
  assert.match(embed.description, /\[asha\]\(https:\/\/github.com\/asha\)/);
  assert.match(embed.description, /first PR merged/);
  assert.match(embed.description, /add \\\*bold\\\* tool/);
  assert.equal(embed.url, 'https://github.com/o/r/pull/1');
});

test('opted-out students are celebrated without a name, title or link', () => {
  const payload = mergedMessage(pull('Shy', '2026-12-16T10:00:00Z', { title: 'Add tool by Shy (https://github.com/Shy)' }), {}, settings({ optOut: ['shy'] }));
  assert.doesNotMatch(payload.embeds[0].description, /Add tool/);
  const [embed] = payload.embeds;
  assert.doesNotMatch(JSON.stringify(payload), /shy/i);
  assert.match(embed.description, /A Cohort 3 contributor/);
  assert.equal(embed.url, undefined);
  assert.equal(embed.thumbnail, undefined);
});

test('leaderboard shows only the top N, ties to whoever got there first', () => {
  const pulls = [
    pull('a', '2026-12-01T00:00:00Z'), pull('a', '2026-12-02T00:00:00Z'), pull('a', '2026-12-03T00:00:00Z'),
    pull('b', '2026-12-01T00:00:00Z'), pull('b', '2026-12-05T00:00:00Z'),
    pull('c', '2026-12-01T00:00:00Z'), pull('c', '2026-12-04T00:00:00Z'),
    pull('d', '2026-12-01T00:00:00Z'), pull('e', '2026-12-01T00:00:00Z'), pull('f', '2026-12-02T00:00:00Z'),
    pull('ankurdotio', '2026-12-01T00:00:00Z'), pull('ankurdotio', '2026-12-02T00:00:00Z'),
    pull('a', null),
  ];
  const top = rankContributors(pulls);
  assert.deepEqual(top.map((entry) => [entry.login, entry.count]), [['a', 3], ['c', 2], ['b', 2], ['d', 1], ['e', 1]]);
  assert.equal(rankContributors(pulls, settings({ leaderboardSize: 10 })).length, 6);
});

test('leaderboard leaves out opted-out students and never posts an empty board', () => {
  const pulls = [pull('shy', '2026-12-01T00:00:00Z'), pull('shy', '2026-12-02T00:00:00Z'), pull('asha', '2026-12-03T00:00:00Z')];
  const payload = leaderboardMessage(pulls, { now: new Date('2026-12-06T00:00:00Z') }, settings({ optOut: ['shy'] }));
  assert.doesNotMatch(payload.embeds[0].description, /shy/);
  assert.match(payload.embeds[0].description, /🥇 \[asha\]/);
  assert.match(payload.embeds[0].description, /3 PRs merged in the last 7 days/);
  assert.equal(payload.embeds[0].title, '🏆 Contributor leaderboard');
  assert.equal(leaderboardMessage([pull('ankurdotio', '2026-12-01T00:00:00Z')]), null);
  assert.equal(leaderboardMessage([pull('shy', '2026-12-01T00:00:00Z')], {}, settings({ optOut: ['shy'] })), null);
});

test('release thanks students merged since the last release', () => {
  const pulls = [
    pull('old', '2026-11-01T00:00:00Z'),
    pull('asha', '2026-12-02T00:00:00Z'), pull('asha', '2026-12-03T00:00:00Z'), pull('shy', '2026-12-04T00:00:00Z'),
    pull('later', '2026-12-20T00:00:00Z'),
  ];
  const merged = mergesBetween(pulls, '2026-12-01T00:00:00Z', '2026-12-10T00:00:00Z');
  assert.equal(merged.length, 3);
  const payload = releaseMessage(
    { tag_name: 'v0.2.0', name: 'v0.2.0', html_url: 'https://x', published_at: '2026-12-10T00:00:00Z' },
    merged,
    settings({ optOut: ['shy'] }),
  );
  const text = payload.embeds[0].description;
  assert.match(text, /Since the last release, 2 contributors got 3 merged PRs/);
  assert.match(text, /Thank you \[asha\]/);
  assert.match(text, /and everyone else who helped/);
  assert.doesNotMatch(text, /shy|old|later/);
});

test('escapeMarkdown neutralizes links and formatting', () => {
  assert.equal(escapeMarkdown('[x](http://evil) *b*'), '\\[x\\](http://evil) \\*b\\*');
});

test('postToDiscord skips quietly without a webhook and throws on errors', async () => {
  const notices = [];
  assert.equal(await postToDiscord({}, { webhookUrl: '', core: { notice: (m) => notices.push(m) } }), false);
  assert.equal(notices.length, 1);
  const ok = await postToDiscord({ a: 1 }, { webhookUrl: 'https://hook/x?thread_id=7', fetchImpl: async (url, init) => {
    assert.equal(url, 'https://hook/x?thread_id=7&wait=true');
    assert.deepEqual(JSON.parse(init.body), { a: 1 });
    return { ok: true };
  } });
  assert.equal(ok, true);
  await assert.rejects(postToDiscord({}, { webhookUrl: 'https://hook', fetchImpl: async () => ({ ok: false, status: 404 }) }), /404/);
});

test('postToDiscord honors the full retry_after delay once', async () => {
  const waits = [];
  const responses = [
    { ok: false, status: 429, json: async () => ({ retry_after: 40 }) },
    { ok: true },
  ];
  const ok = await postToDiscord({}, { webhookUrl: 'https://hook', wait: async (ms) => waits.push(ms), fetchImpl: async () => responses.shift() });
  assert.equal(ok, true);
  assert.deepEqual(waits, [40_000]);

  const limited = { ok: false, status: 429, json: async () => ({ retry_after: 1.5 }) };
  await assert.rejects(postToDiscord({}, { webhookUrl: 'https://hook', wait: async () => {}, fetchImpl: async () => limited }), /429/);
});

function fakeGithub(pulls) {
  return { paginate: async () => pulls, rest: { pulls: { list: () => {} } } };
}

async function withFetch(fn) {
  const sent = [];
  const realFetch = global.fetch;
  const realHook = process.env.DISCORD_WEBHOOK_URL;
  global.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; };
  process.env.DISCORD_WEBHOOK_URL = 'https://hook';
  try {
    await fn();
  } finally {
    global.fetch = realFetch;
    if (realHook === undefined) delete process.env.DISCORD_WEBHOOK_URL; else process.env.DISCORD_WEBHOOK_URL = realHook;
  }
  return sent;
}

const core = { notice: () => {} };
const context = (payload) => ({ repo: { owner: 'o', repo: 'r' }, payload });

test('merged run posts merged PRs and stays silent for closed-unmerged ones', async () => {
  const merged = pull('asha', '2026-12-16T10:00:00Z');
  const closed = pull('asha', null);
  const sent = await withFetch(async () => {
    await runMerged({ github: fakeGithub([merged]), context: context({ action: 'closed', pull_request: merged }), core });
    await runMerged({ github: fakeGithub([merged]), context: context({ action: 'closed', pull_request: closed }), core });
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds[0].title, 'First contribution merged');
});

test('leaderboard run posts nothing when there are no student merges', async () => {
  const sent = await withFetch(async () => {
    await runLeaderboard({ github: fakeGithub([]), context: context({}), core });
  });
  assert.equal(sent.length, 0);
});
