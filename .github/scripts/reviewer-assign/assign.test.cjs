'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const run = require('./assign.cjs');
const { marker } = require('./lib.cjs');

const HOUR = 3600e3;
const T0 = Date.parse('2026-01-01T00:00:00Z');
const config = { reviewers: ['ann', 'bob', 'cy'], reviewHours: 48, maxRounds: 3, label: 'needs-peer-review' };
const bot = { login: 'github-actions[bot]' };

// A small in-memory stand-in for the GitHub API: it records every comment and label the script writes.
function fakeGithub({ pulls, closed = [], issueComments = {}, reviews = {}, reviewComments = {} }) {
  const written = { comments: [], labels: [], closedListCalls: 0, closedTimelineReads: 0, removed: [] };
  const rest = {
    pulls: {
      list: async () => { written.closedListCalls += 1; return { data: closed }; },
      listReviews: 'reviews',
      listReviewComments: 'reviewComments',
    },
    issues: {
      listComments: 'issueComments',
      createComment: async ({ issue_number, body }) => {
        written.comments.push({ number: issue_number, body });
        (issueComments[issue_number] ||= []).push({ user: bot, body, created_at: new Date().toISOString() });
      },
      addLabels: async ({ issue_number, labels }) => written.labels.push({ number: issue_number, labels }),
      removeLabel: async ({ issue_number, name }) => { written.removed.push({ number: issue_number, name }); },
    },
  };
  const github = {
    rest,
    paginate: async (method, params) => {
      if (method === rest.pulls.list) return pulls;
      if (method === 'issueComments') {
        if (closed.some((item) => item.number === params.issue_number)) written.closedTimelineReads += 1;
        return issueComments[params.issue_number] || [];
      }
      if (method === 'reviews') return reviews[params.pull_number] || [];
      if (method === 'reviewComments') return reviewComments[params.pull_number] || [];
      throw new Error(`unexpected call ${method}`);
    },
  };
  return { github, written };
}

const context = { repo: { owner: 'o', repo: 'r' } };
const core = { info() {}, notice() {} };
const pull = (extra = {}) => ({ number: 1, draft: false, labels: [{ name: 'needs-peer-review' }], user: { login: 'stu', type: 'User' }, head: { sha: 'new' }, ...extra });
const assigned = (login, hours, sha, extra = {}) => ({
  user: bot, created_at: new Date(T0 - hours * HOUR).toISOString(),
  body: marker({ login, time: new Date(T0 - hours * HOUR).toISOString(), round: 1, sha, ...extra }),
});

test('a new PR gets one reviewer, a comment and the label', async () => {
  const { github, written } = fakeGithub({ pulls: [pull({ labels: [] })] });
  await run({ github, context, core, config, now: T0 });
  assert.equal(written.comments.length, 1);
  assert.match(written.comments[0].body, /@ann/);
  assert.deepEqual(written.labels, [{ number: 1, labels: ['needs-peer-review'] }]);
});

test('an overdue reviewer is replaced by someone else', async () => {
  const { github, written } = fakeGithub({ pulls: [pull({ head: { sha: 'x' } })], issueComments: { 1: [assigned('ann', 49, 'x')] } });
  await run({ github, context, core, config, now: T0 });
  assert.match(written.comments[0].body, /@(bob|cy)/);
  assert.match(written.comments[0].body, /@ann has not had a chance/);
});

test('new commits give the same reviewer a fresh window, and the next sweep does not replace them', async () => {
  const state = { pulls: [pull()], issueComments: { 1: [assigned('ann', 49, 'old')] } };
  const { github, written } = fakeGithub(state);
  await run({ github, context, core, config, now: T0 });
  assert.equal(written.comments.length, 1);
  assert.match(written.comments[0].body, /New commits were pushed\. @ann/);
  await run({ github, context, core, config, now: T0 + HOUR });
  assert.equal(written.comments.length, 1);
});

test('after a refresh, a late reply in an outdated thread does not count as a response', async () => {
  // The refresh happened 49 hours ago on head "new". The reply reports "new" but its thread started on "old".
  const reply = { user: { login: 'ann' }, created_at: new Date(T0 - 1 * HOUR).toISOString(), commit_id: 'new', original_commit_id: 'old', in_reply_to_id: 9 };
  const { github, written } = fakeGithub({
    pulls: [pull()],
    issueComments: { 1: [assigned('ann', 100, 'old'), assigned('ann', 49, 'new', { refresh: true })] },
    reviewComments: { 1: [reply] },
  });
  await run({ github, context, core, config, now: T0 });
  assert.equal(written.comments.length, 1);
  assert.match(written.comments[0].body, /@ann has not had a chance/);
});

test('a line comment that started on the latest commit does count', async () => {
  const fresh = { user: { login: 'ann' }, created_at: new Date(T0 - 1 * HOUR).toISOString(), commit_id: 'new', original_commit_id: 'new' };
  const { github, written } = fakeGithub({
    pulls: [pull()], issueComments: { 1: [assigned('ann', 49, 'new')] }, reviewComments: { 1: [fresh] },
  });
  await run({ github, context, core, config, now: T0 });
  assert.equal(written.comments.length, 0);
});

test('a missing label is restored on an existing assignment', async () => {
  const { github, written } = fakeGithub({ pulls: [pull({ labels: [] })], issueComments: { 1: [assigned('ann', 1, 'new')] } });
  await run({ github, context, core, config, now: T0 });
  assert.deepEqual(written.labels, [{ number: 1, labels: ['needs-peer-review'] }]);
});

test('a reviewer who already answered the latest commit is free again when the next PR is assigned', async () => {
  const review = { user: { login: 'ann' }, submitted_at: new Date(T0 - 1 * HOUR).toISOString(), commit_id: 'h1', state: 'APPROVED' };
  const { github, written } = fakeGithub({
    pulls: [
      pull({ number: 1, head: { sha: 'h1' } }), // ann approved this head and is now waiting on the maintainer
      pull({ number: 2, head: { sha: 'h' } }), // bob is still working on this one
      pull({ number: 3, head: { sha: 'h' } }), // cy is still working on this one
      pull({ number: 4, labels: [], head: { sha: 'h' } }), // new PR that needs a reviewer
    ],
    issueComments: {
      1: [assigned('ann', 5, 'h1')],
      2: [assigned('bob', 6, 'h')],
      3: [assigned('cy', 7, 'h')],
    },
    reviews: { 1: [review] },
  });
  await run({ github, context, core, config, now: T0 });
  assert.equal(written.comments.length, 1);
  assert.equal(written.comments[0].number, 4);
  assert.match(written.comments[0].body, /@ann, please review/);
});

test('a reviewer who only answered an older commit still counts as busy', async () => {
  const review = { user: { login: 'ann' }, submitted_at: new Date(T0 - 1 * HOUR).toISOString(), commit_id: 'old', state: 'APPROVED' };
  const { github, written } = fakeGithub({
    pulls: [
      pull({ number: 1, head: { sha: 'h1' } }),
      pull({ number: 2, head: { sha: 'h' } }),
      pull({ number: 3, head: { sha: 'h' } }),
      pull({ number: 4, labels: [], head: { sha: 'h' } }),
    ],
    issueComments: {
      1: [assigned('ann', 5, 'h1')],
      2: [assigned('bob', 6, 'h')],
      3: [assigned('cy', 7, 'h')],
    },
    reviews: { 1: [review] },
  });
  await run({ github, context, core, config, now: T0 });
  const asked = written.comments.find((item) => item.number === 4);
  assert.match(asked.body, /@cy, please review/);
});

const spare = { ...config, reviewers: ['ann', 'bob', 'cy', 'dee'] };

test('after maxRounds real assignments an overdue PR is left alone even though a spare reviewer exists', async () => {
  const { github, written } = fakeGithub({
    pulls: [pull({ head: { sha: 'x' } })],
    issueComments: { 1: [assigned('ann', 200, 'x'), assigned('bob', 120, 'x'), assigned('cy', 49, 'x')] },
  });
  await run({ github, context, core, config: spare, now: T0 });
  assert.equal(written.comments.length, 0);
});

test('refresh notes do not use up rounds, so two assignments plus a refresh still allow a third', async () => {
  const { github, written } = fakeGithub({
    pulls: [pull({ head: { sha: 'x' } })],
    issueComments: { 1: [assigned('ann', 200, 'x'), assigned('bob', 120, 'x'), assigned('bob', 49, 'x', { refresh: true })] },
  });
  await run({ github, context, core, config: spare, now: T0 });
  assert.equal(written.comments.length, 1);
  assert.match(written.comments[0].body, /@bob has not had a chance/);
  assert.match(written.comments[0].body, /@(cy|dee), please review/);
});

test('refreshing a request moves that reviewer to the back of the line for the rest of the sweep', async () => {
  const { github, written } = fakeGithub({
    pulls: [
      pull({ number: 1, head: { sha: 'new' } }), // ann was asked long ago about an older commit, so she gets a refresh
      pull({ number: 2, head: { sha: 'h' } }), // bob is busy with this one
      pull({ number: 3, labels: [], head: { sha: 'h' } }), // new PR that needs a reviewer
    ],
    issueComments: { 1: [assigned('ann', 8, 'old')], 2: [assigned('bob', 6, 'h')] },
  });
  await run({ github, context, core, config: { ...config, reviewers: ['ann', 'bob'] }, now: T0 });
  const asked = written.comments.find((item) => item.number === 3);
  assert.match(asked.body, /@bob, please review/);
});

test('a quiet sweep never reads closed PR history', async () => {
  const closed = [{ number: 99 }];
  const { github, written } = fakeGithub({
    pulls: [pull({ head: { sha: 'x' } })], closed, issueComments: { 1: [assigned('ann', 2, 'x')], 99: [assigned('bob', 1, 'x')] },
  });
  await run({ github, context, core, config, now: T0 });
  assert.equal(written.comments.length, 0);
  assert.equal(written.closedListCalls, 0);
  assert.equal(written.closedTimelineReads, 0);
});

test('closed PR history is read once, and only when a reviewer has to be picked', async () => {
  const closed = [{ number: 99 }];
  const { github, written } = fakeGithub({
    pulls: [pull({ number: 4, labels: [], head: { sha: 'h' } }), pull({ number: 5, labels: [], head: { sha: 'h' } })],
    closed,
    issueComments: { 99: [assigned('ann', 1, 'x')] },
  });
  await run({ github, context, core, config: { ...config, reviewers: ['ann', 'bob'] }, now: T0 });
  assert.equal(written.closedListCalls, 1);
  assert.equal(written.closedTimelineReads, 1);
  // ann was asked most recently on a closed PR, so the first new PR goes to bob.
  assert.match(written.comments[0].body, /@bob, please review/);
});

test('a reviewer listed as Ann still counts the work assigned to ann', async () => {
  const { github, written } = fakeGithub({
    pulls: [pull({ number: 2, head: { sha: 'h' } }), pull({ number: 3, labels: [], head: { sha: 'h' } })],
    issueComments: { 2: [assigned('ann', 5, 'h')] },
  });
  await run({ github, context, core, config: { ...config, reviewers: ['Ann', 'bob'] }, now: T0 });
  assert.match(written.comments[0].body, /@bob, please review/);
});

test('drafts, bots, maintainer PRs and peer-approved PRs are never assigned or labelled', async () => {
  const skippedPulls = [
    pull({ number: 11, labels: [], draft: true }),
    pull({ number: 12, labels: [], user: { login: 'dependabot[bot]', type: 'Bot' } }),
    pull({ number: 13, labels: [], user: { login: 'ankurdotio', type: 'User' } }),
    pull({ number: 14, labels: [{ name: 'peer-approved' }] }),
  ];
  const { github, written } = fakeGithub({ pulls: skippedPulls });
  await run({ github, context, core, config, now: T0 });
  assert.equal(written.comments.length, 0);
  assert.equal(written.labels.length, 0);
  assert.deepEqual(written.removed, []);
});

test('a stale needs-peer-review label is removed only from a peer-approved PR', async () => {
  const { github, written } = fakeGithub({
    pulls: [
      pull({ number: 21, labels: [{ name: 'peer-approved' }, { name: 'needs-peer-review' }] }),
      pull({ number: 22, labels: [{ name: 'needs-peer-review' }], draft: true }),
      pull({ number: 23, labels: [{ name: 'peer-approved' }] }),
    ],
    issueComments: { 21: [assigned('ann', 2, 'new')] },
  });
  await run({ github, context, core, config, now: T0 });
  assert.deepEqual(written.removed, [{ number: 21, name: 'needs-peer-review' }]);
  assert.equal(written.comments.length, 0);
});

test('author and maintainer names are compared without regard to capitalization', async () => {
  const { github, written } = fakeGithub({
    pulls: [
      pull({ number: 41, labels: [], user: { login: 'ANN', type: 'User' }, head: { sha: 'h' } }),
      pull({ number: 42, labels: [], user: { login: 'AnkurDotIO', type: 'User' }, head: { sha: 'h' } }),
    ],
  });
  await run({ github, context, core, config: { ...config, reviewers: ['ann', 'bob'] }, now: T0 });
  // The author is never asked to review their own PR, and the maintainer's PR is left alone.
  assert.equal(written.comments.length, 1);
  assert.equal(written.comments[0].number, 41);
  assert.match(written.comments[0].body, /@bob, please review/);
});
