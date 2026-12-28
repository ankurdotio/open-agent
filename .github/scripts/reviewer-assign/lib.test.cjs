'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { marker, parseAssignments, pickReviewer, hasResponded, commentsOnHead, isOverdue } = require('./lib.cjs');

const bot = { login: 'github-actions[bot]' };

test('parseAssignments reads only notes written by the bot, oldest first', () => {
  const comments = [
    { user: bot, body: `hi ${marker({ login: 'b', time: '2026-01-02T00:00:00Z', round: 2 })}` },
    { user: bot, body: marker({ login: 'a', time: '2026-01-01T00:00:00Z', round: 1 }) },
    { user: { login: 'student' }, body: marker({ login: 'evil', time: '2026-01-03T00:00:00Z', round: 3 }) },
  ];
  assert.deepEqual(parseAssignments(comments).map((item) => item.login), ['a', 'b']);
});

test('pickReviewer skips the author and anyone already asked', () => {
  const reviewers = ['Ann', 'bob', 'cy'];
  assert.equal(pickReviewer({ reviewers, author: 'ann' }), 'bob');
  assert.equal(pickReviewer({ reviewers, author: 'ann', exclude: ['bob'] }), 'cy');
  assert.equal(pickReviewer({ reviewers, author: 'ann', exclude: ['bob', 'cy'] }), null);
});

test('pickReviewer prefers the lightest load, then the longest wait', () => {
  const reviewers = ['a', 'b', 'c'];
  assert.equal(pickReviewer({ reviewers, author: 'x', load: { a: 2, b: 1, c: 1 }, lastAssigned: { b: 50, c: 10 } }), 'c');
  assert.equal(pickReviewer({ reviewers, author: 'x', load: { a: 0, b: 1, c: 1 } }), 'a');
});

test('hasResponded needs a review or comment after the request', () => {
  const since = '2026-01-01T00:00:00Z';
  const before = { user: { login: 'a' }, submitted_at: '2025-12-31T00:00:00Z' };
  const after = { user: { login: 'A' }, created_at: '2026-01-01T05:00:00Z' };
  assert.equal(hasResponded({ login: 'a', since, reviews: [before] }), false);
  assert.equal(hasResponded({ login: 'a', since, comments: [after] }), true);
  assert.equal(hasResponded({ login: 'b', since, comments: [after] }), false);
});

test('hasResponded ignores a review of an older commit', () => {
  const review = { user: { login: 'a' }, submitted_at: '2026-01-01T05:00:00Z', commit_id: 'old' };
  assert.equal(hasResponded({ login: 'a', since: '2026-01-01T00:00:00Z', headSha: 'new', reviews: [review] }), false);
  assert.equal(hasResponded({ login: 'a', since: '2026-01-01T00:00:00Z', headSha: 'old', reviews: [review] }), true);
});

test('isOverdue turns true once the review window has passed', () => {
  const assignedAt = '2026-01-01T00:00:00Z';
  const base = Date.parse(assignedAt);
  assert.equal(isOverdue({ assignedAt, now: base + 47 * 3600e3, hours: 48 }), false);
  assert.equal(isOverdue({ assignedAt, now: base + 48 * 3600e3, hours: 48 }), true);
});

test('a reply in an old thread does not count even when it reports the newest commit', () => {
  const since = '2026-01-01T00:00:00Z';
  const reply = { user: { login: 'a' }, created_at: '2026-01-02T00:00:00Z', commit_id: 'new', original_commit_id: 'old', in_reply_to_id: 5 };
  const fresh = { user: { login: 'a' }, created_at: '2026-01-02T00:00:00Z', commit_id: 'new', original_commit_id: 'new' };
  assert.equal(hasResponded({ login: 'a', since, headSha: 'new', comments: commentsOnHead([reply], 'new') }), false);
  assert.equal(hasResponded({ login: 'a', since, headSha: 'new', comments: commentsOnHead([reply, fresh], 'new') }), true);
});

test('pickReviewer treats logins case-insensitively for load and history', () => {
  const reviewers = ['Ann', 'bob'];
  assert.equal(pickReviewer({ reviewers, author: 'x', load: { ann: 1 } }), 'bob');
  assert.equal(pickReviewer({ reviewers, author: 'x', lastAssigned: { ann: 50 } }), 'bob');
});

test('the asked-at time is the bot comment time, so a student comment in between is not a response', () => {
  const comments = [{
    user: bot,
    created_at: '2026-01-01T00:00:10Z',
    body: marker({ login: 'ann', time: '2026-01-01T00:00:00Z', round: 1, sha: 'x' }),
  }];
  const [assignment] = parseAssignments(comments);
  assert.equal(assignment.time, '2026-01-01T00:00:10Z');
  const early = { user: { login: 'ann' }, created_at: '2026-01-01T00:00:05Z' };
  assert.equal(hasResponded({ login: 'ann', since: assignment.time, comments: [early] }), false);
});
