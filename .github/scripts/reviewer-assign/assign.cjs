'use strict';

const fs = require('node:fs');
const { marker, parseAssignments, pickReviewer, hasResponded, commentsOnHead, isOverdue, loginKey: key, sameLogin } = require('./lib.cjs');

const MAINTAINERS = ['ankurdotio'];
const PEER_APPROVED = 'peer-approved';

function labelNames(pull) {
  return (pull.labels || []).map((label) => (typeof label === 'string' ? label : label.name));
}

function skipped(pull) {
  return pull.draft
    || pull.user.type === 'Bot'
    || MAINTAINERS.some((login) => sameLogin(login, pull.user.login))
    || labelNames(pull).includes(PEER_APPROVED);
}

module.exports = async function run({ github, context, core, config, now = Date.now() }) {
  const { owner, repo } = context.repo;
  const settings = config || JSON.parse(fs.readFileSync('.github/reviewers.json', 'utf8'));
  const reviewers = settings.reviewers || [];
  if (reviewers.length === 0) {
    core.notice('.github/reviewers.json has no reviewers yet, so nothing was assigned.');
    return;
  }

  const paginate = (method, params) => github.paginate(method, { owner, repo, per_page: 100, ...params });
  const pulls = await paginate(github.rest.pulls.list, { state: 'open' });
  const state = new Map();
  for (const pull of pulls) {
    const comments = await paginate(github.rest.issues.listComments, { issue_number: pull.number });
    state.set(pull.number, { comments, assignments: parseAssignments(comments) });
  }

  // Has the current reviewer already answered the latest commit? Worked out once and used for load and rotation.
  for (const pull of pulls) {
    const info = state.get(pull.number);
    const current = info.assignments.at(-1);
    if (!current || skipped(pull)) continue;
    const reviews = await paginate(github.rest.pulls.listReviews, { pull_number: pull.number });
    const reviewComments = await paginate(github.rest.pulls.listReviewComments, { pull_number: pull.number });
    // Line comments always have to belong to the latest commit, even on later sweeps. Conversation comments
    // are only trusted while the head is unchanged, because they carry no commit.
    const headChanged = Boolean(current.sha) && current.sha !== pull.head.sha;
    const usable = [...(headChanged ? [] : info.comments), ...commentsOnHead(reviewComments, pull.head.sha)];
    info.headChanged = headChanged;
    info.responded = hasResponded({
      login: current.login, since: current.time, headSha: pull.head.sha, reviews, comments: usable,
    });
  }

  // How many open PRs each reviewer holds, and when each was last asked.
  const load = {};
  const lastAssigned = {};
  for (const pull of pulls) {
    const current = state.get(pull.number).assignments.at(-1);
    // A reviewer who has answered the latest commit is only waiting on the maintainer, so they are free again.
    if (current && !skipped(pull) && !state.get(pull.number).responded) load[key(current.login)] = (load[key(current.login)] || 0) + 1;
    for (const item of state.get(pull.number).assignments) {
      lastAssigned[key(item.login)] = Math.max(lastAssigned[key(item.login)] || 0, Date.parse(item.time));
    }
  }

  // Recently closed PRs still count towards rotation, so the same student isn't picked again and again.
  // That history is only read once a reviewer actually has to be chosen, so a quiet sweep never fetches it.
  let closedHistoryLoaded = false;
  async function loadClosedHistory() {
    if (closedHistoryLoaded) return;
    closedHistoryLoaded = true;
    const closed = (await github.rest.pulls.list({ owner, repo, state: 'closed', sort: 'updated', direction: 'desc', per_page: 30 })).data;
    for (const pull of closed) {
      const comments = await paginate(github.rest.issues.listComments, { issue_number: pull.number });
      for (const item of parseAssignments(comments)) {
        lastAssigned[key(item.login)] = Math.max(lastAssigned[key(item.login)] || 0, Date.parse(item.time));
      }
    }
  }

  async function assign(pull, assignments, reason) {
    await loadClosedHistory();
    const exclude = assignments.map((item) => item.login);
    const login = pickReviewer({ reviewers, author: pull.user.login, exclude, load, lastAssigned });
    if (!login) return false;
    const round = assignments.filter((item) => !item.refresh).length + 1;
    const time = new Date(now).toISOString();
    const intro = reason === 'overdue'
      ? `@${assignments.at(-1).login} has not had a chance to review in ${settings.reviewHours} hours, so this PR moves to a new reviewer.`
      : 'Thanks for the PR! A classmate will review it.';
    await github.rest.issues.createComment({
      owner, repo, issue_number: pull.number,
      body: `${intro}\n\n@${login}, please review this PR using the checklist in [REVIEWING.md](https://github.com/${owner}/${repo}/blob/main/REVIEWING.md). Approve the latest commit if it is good, or leave kind, specific comments. Please respond within ${settings.reviewHours} hours.\n\n${marker({ login, time, round, sha: pull.head.sha })}`,
    });
    await github.rest.issues.addLabels({ owner, repo, issue_number: pull.number, labels: [settings.label] });
    // The earlier reviewer's open review only goes away once someone else has taken over.
    if (assignments.length > 0) {
      const previous = assignments.at(-1).login;
      load[key(previous)] = Math.max((load[key(previous)] || 1) - 1, 0);
    }
    load[key(login)] = (load[key(login)] || 0) + 1;
    lastAssigned[key(login)] = now;
    core.info(`PR #${pull.number}: asked ${login} (round ${round}).`);
    return true;
  }

  for (const pull of pulls) {
    const { assignments } = state.get(pull.number);
    if (skipped(pull)) {
      if (labelNames(pull).includes(PEER_APPROVED) && labelNames(pull).includes(settings.label)) {
        await github.rest.issues.removeLabel({ owner, repo, issue_number: pull.number, name: settings.label }).catch(() => {});
      }
      continue;
    }
    const current = assignments.at(-1);
    if (!current) {
      await assign(pull, assignments, 'new');
      continue;
    }
    // Restore the label if it was lost, for example when a new commit cleared peer-approved.
    if (!labelNames(pull).includes(settings.label)) {
      await github.rest.issues.addLabels({ owner, repo, issue_number: pull.number, labels: [settings.label] });
    }
    const { responded, headChanged } = state.get(pull.number);
    if (responded) continue;
    // New commits since the request and no review of them yet: give the same reviewer a fresh window.
    if (headChanged) {
      await github.rest.issues.createComment({
        owner, repo, issue_number: pull.number,
        body: `New commits were pushed. @${current.login}, please take another look when you can, within ${settings.reviewHours} hours.\n\n${marker({ login: current.login, time: new Date(now).toISOString(), round: current.round, sha: pull.head.sha, refresh: true })}`,
      });
      lastAssigned[key(current.login)] = now;
      continue;
    }
    if (assignments.filter((item) => !item.refresh).length >= settings.maxRounds) continue;
    if (!isOverdue({ assignedAt: current.time, now, hours: settings.reviewHours })) continue;
    await assign(pull, assignments, 'overdue');
  }
};
