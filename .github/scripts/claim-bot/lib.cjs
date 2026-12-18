'use strict';

const HOUR = 60 * 60 * 1000;

function parseCommand(body = '') {
  const firstWord = body.trim().split(/\s+/, 1)[0] || '';
  return /^\/(?:claim|unclaim|assign)$/.test(firstWord) ? firstWord : null;
}

function parseClosingIssues(body = '') {
  const matches = [];
  const pattern = /\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\s+#(\d+)((?:\s*(?:,|and)\s*#\d+)*)/gi;
  for (const match of body.matchAll(pattern)) {
    for (const number of match[0].matchAll(/#(\d+)/g)) matches.push(Number(number[1]));
  }
  return [...new Set(matches)];
}

function parseMarkers(comments = []) {
  const markers = [];
  for (const comment of comments) {
    if (comment.user?.login !== 'github-actions[bot]') continue;
    const pattern = /<!-- claim-bot:([a-z-]+) (\{.*?\}) -->/g;
    for (const match of comment.body?.matchAll(pattern) || []) {
      try {
        markers.push({ kind: match[1], ...JSON.parse(match[2]), comment });
      } catch {
        // Ignore malformed bot markers.
      }
    }
  }
  return markers.sort((a, b) => Date.parse(a.time || a.claimTime || 0) - Date.parse(b.time || b.claimTime || 0));
}

function getCurrentClaim(markers, assignee) {
  return [...markers].reverse().find((marker) => marker.kind === 'claimed' && marker.login === assignee) || null;
}

function labelNames(item) {
  return (item.labels || []).map((label) => typeof label === 'string' ? label : label.name);
}

function orderValue(value) {
  return Number.isFinite(value) ? value : Infinity;
}

function compareOrder(a, b) {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

function getAssignedAt(events = [], login) {
  const assigned = events
    .filter((event) => event.event === 'assigned' && event.assignee?.login === login)
    .map((event) => ({ assignedAt: Date.parse(event.created_at), eventId: event.id }))
    .sort((a, b) => compareOrder([orderValue(a.assignedAt), orderValue(a.eventId)], [orderValue(b.assignedAt), orderValue(b.eventId)]));
  return assigned.at(-1) || { assignedAt: null, eventId: null };
}

// Orders claims by when the student was assigned, so every run that sees the same claims agrees on which to keep.
// A claim without a visible assignment event counts as the newest. Exempt claims (a maintainer's /assign) never count.
function decideClaimLimit({ claims, max }) {
  const ranked = claims
    .filter((claim) => !claim.exempt)
    .map((claim) => ({ number: claim.number, order: [orderValue(claim.assignedAt), orderValue(claim.eventId), claim.number] }))
    .sort((a, b) => compareOrder(a.order, b.order))
    .map((claim) => claim.number);
  return { keep: ranked.slice(0, max), release: ranked.slice(max) };
}

function getRequestLogin(comment, maintainers) {
  const command = parseCommand(comment.body);
  const author = comment.user?.login;
  if (command === '/claim') return author;
  if (command !== '/assign' || !maintainers.includes(author)) return null;
  const target = comment.body.trim().split(/\s+/)[1];
  return target?.startsWith('@') ? target.slice(1) : null;
}

// Keeps the student who asked first (a /claim, or a maintainer's /assign) since the issue was last released.
function decideAssignees({ assignees = [], comments = [], maintainers = [] }) {
  const students = assignees.map((assignee) => assignee.login).filter((login) => !maintainers.includes(login));
  if (students.length <= 1) return { keep: students[0] || null, remove: [] };

  const order = (comment) => [orderValue(Date.parse(comment.created_at)), orderValue(comment.id)];
  const sorted = [...comments].sort((a, b) => compareOrder(order(a), order(b)));
  const roundStart = parseMarkers(sorted)
    .filter((item) => item.kind === 'released' || item.kind === 'undone')
    .map((item) => order(item.comment))
    .sort(compareOrder)
    .at(-1);
  const firstRequest = new Map();
  for (const comment of sorted) {
    if (roundStart && compareOrder(order(comment), roundStart) <= 0) continue;
    const login = getRequestLogin(comment, maintainers);
    if (students.includes(login) && !firstRequest.has(login)) firstRequest.set(login, order(comment));
  }
  const ranked = students
    .map((login, index) => ({ login, order: [...(firstRequest.get(login) || [Infinity, Infinity]), index] }))
    .sort((a, b) => compareOrder(a.order, b.order))
    .map((student) => student.login);
  return { keep: ranked[0], remove: ranked.slice(1) };
}

// An open PR counts as linked only when its description closes exactly this one issue, matching the PR check.
function findLinkedPull(pulls, issueNumber, author, excludeNumber = null) {
  return pulls.find((pull) => {
    if (pull.state !== 'open' || pull.number === excludeNumber || pull.user?.login !== author) return false;
    const linked = parseClosingIssues(pull.body || '');
    return linked.length === 1 && linked[0] === issueNumber;
  }) || null;
}

function decidePullClosed({ pull, issue, openPulls, config }) {
  const author = pull.user?.login;
  if (!labelNames(issue).includes(config.labels.inReview) || !issue.assignees?.some((item) => item.login === author)) {
    return { action: 'none' };
  }
  const other = findLinkedPull(openPulls, issue.number, author, pull.number);
  return other ? { action: 'keep', pull: other } : { action: 'release' };
}

function pullStillMatches(listed, fresh) {
  const issues = (pull) => parseClosingIssues(pull.body || '').sort((a, b) => a - b).join(',');
  return fresh.state === 'open' && fresh.head?.sha === listed.head?.sha && issues(fresh) === issues(listed);
}

function getIssueLevel(labels, levels) {
  const names = labels.map((label) => typeof label === 'string' ? label : label.name);
  return Math.max(0, ...Object.entries(levels)
    .filter(([label]) => names.includes(label))
    .map(([, required]) => required));
}

// Returns the label with the lowest merged-PR ceiling on this issue, or null when no label sets one.
function getMaxMerged(labels, maxMergedForLevel = {}) {
  const names = labels.map((label) => typeof label === 'string' ? label : label.name);
  return Object.entries(maxMergedForLevel)
    .filter(([label]) => names.includes(label))
    .map(([label, max]) => ({ label, max }))
    .sort((a, b) => a.max - b.max)[0] || null;
}

// Counting merged PRs is a search API call, so it is made only when a label sets a minimum or a maximum.
function needsMergedCount(labels, config) {
  return getIssueLevel(labels, config.levels) > 0 || getMaxMerged(labels, config.maxMergedForLevel) !== null;
}

// Picks the hardest level a student with this many merged PRs can claim, to suggest in a reply.
function suggestLevel(mergedPrCount, config) {
  return Object.entries(config.levels)
    .filter(([label, min]) => mergedPrCount >= min && mergedPrCount <= (config.maxMergedForLevel?.[label] ?? Infinity))
    .sort(([, a], [, b]) => b - a)[0]?.[0] || null;
}

// The text after /claim in the same comment, with each run of whitespace counted as one space.
function getClaimNote(body = '') {
  return body.trim().replace(/^\/claim(?=\s|$)/, '').replace(/\s+/g, ' ').trim();
}

// Checks that need only the freshly fetched issue and the comment, so a burst of /claim comments
// on a closed, claimed or not-yet-open issue is answered without any other API call.
function decideClaimGate({ issue, labels = labelNames(issue), body = '/claim', config }) {
  const assignee = issue.assignees?.[0]?.login || null;
  if (issue.state !== 'open') return { ok: false, reason: 'closed' };
  if (assignee || labels.includes(config.labels.claimed) || labels.includes(config.labels.inReview)) {
    return { ok: false, reason: 'claimed', assignee };
  }
  if (!labels.includes(config.labels.available)) return { ok: false, reason: 'not-open' };
  if (config.requireClaimNote && [...getClaimNote(body)].length < config.minClaimNoteLength) {
    return { ok: false, reason: 'note', min: config.minClaimNoteLength };
  }
  return { ok: true };
}

// Pass mergedPrCount: null to skip the count. If the issue's level needs it, the result is
// 'needs-merged-count' after every other check has passed; count then and decide again.
function decideClaim({ issue, user, labels, body, activeClaims, markers, mergedPrCount, now, config }) {
  const gate = decideClaimGate({ issue, labels, body, config });
  if (!gate.ok) return gate;
  if (activeClaims.length >= config.maxActiveClaims) {
    return { ok: false, reason: 'active-claim', issue: activeClaims[0] };
  }
  const cooldown = [...markers].reverse().find((marker) =>
    marker.kind === 'released' && marker.login === user &&
    now - Date.parse(marker.time) < config.reclaimCooldownHours * HOUR);
  if (cooldown) {
    return {
      ok: false,
      reason: 'cooldown',
      availableAt: Date.parse(cooldown.time) + config.reclaimCooldownHours * HOUR,
    };
  }
  const issueLabels = issue.labels || [];
  if (needsMergedCount(issueLabels, config)) {
    if (!Number.isFinite(mergedPrCount)) return { ok: false, reason: 'needs-merged-count' };
    const required = getIssueLevel(issueLabels, config.levels);
    if (mergedPrCount < required) return { ok: false, reason: 'level', required, actual: mergedPrCount };
    const ceiling = getMaxMerged(issueLabels, config.maxMergedForLevel);
    if (ceiling && mergedPrCount > ceiling.max) {
      return { ok: false, reason: 'too-many-merged', label: ceiling.label, max: ceiling.max, actual: mergedPrCount };
    }
  }
  return { ok: true, deadline: now + config.claimHours * HOUR };
}

function decideRelease({ assignee, requester, maintainers }) {
  return requester === assignee || maintainers.includes(requester);
}

function decideClaimSweep({ claim, now, config }) {
  if (!claim || !Number.isFinite(Date.parse(claim.time))) return { action: 'repair' };
  const elapsed = now - Date.parse(claim.time);
  if (elapsed >= config.claimHours * HOUR) return { action: 'release' };
  if (elapsed >= config.warnAfterHours * HOUR && claim.warned !== true) return { action: 'warn' };
  return { action: 'wait', remaining: config.claimHours * HOUR - elapsed };
}

function hasCurrentHeadApproval(reviews, author, headSha, maintainers) {
  return reviews.some((review) =>
    review.state === 'APPROVED' &&
    review.commit_id === headSha &&
    review.user?.login !== author &&
    !maintainers.includes(review.user?.login));
}

function getNewestReview(reviews) {
  return [...reviews].sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at))[0] || null;
}

// New work is detected by the head SHA moving past the reviewed commit; commit dates can be set to anything.
function decideStaleReview({ review, headSha, now, config, warned = false }) {
  if (!review || review.state !== 'CHANGES_REQUESTED' || !review.commit_id || review.commit_id !== headSha) {
    return { action: 'wait' };
  }
  const deadline = Date.parse(review.submitted_at) + config.staleReviewHours * HOUR;
  const remaining = deadline - now;
  if (remaining <= 0) return { action: 'close', deadline };
  if (remaining <= config.staleReviewWarnHours * HOUR && !warned) return { action: 'warn', deadline, remaining };
  return { action: 'wait', deadline, remaining };
}

function formatIst(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(timestamp));
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('weekday')} ${part('day')} ${part('month')}, ${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()} IST`;
}

function marker(kind, data) {
  return `<!-- claim-bot:${kind} ${JSON.stringify(data)} -->`;
}

function formatAssigneeFix(keep, remove) {
  return `Only one student can hold an issue. @${keep} asked first, so I removed ${remove.map((login) => `@${login}`).join(', ')}.`;
}

module.exports = {
  HOUR,
  decideAssignees,
  decideClaim,
  decideClaimGate,
  decideClaimLimit,
  decideClaimSweep,
  decidePullClosed,
  decideRelease,
  decideStaleReview,
  findLinkedPull,
  formatAssigneeFix,
  formatIst,
  getAssignedAt,
  getClaimNote,
  getCurrentClaim,
  getIssueLevel,
  getMaxMerged,
  getNewestReview,
  hasCurrentHeadApproval,
  labelNames,
  marker,
  needsMergedCount,
  parseClosingIssues,
  parseCommand,
  parseMarkers,
  pullStillMatches,
  suggestLevel,
};
