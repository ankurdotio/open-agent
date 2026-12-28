'use strict';

const HOUR = 60 * 60 * 1000;
const MARKER = /<!-- reviewer-assign:(\{.*?\}) -->/g;

function marker(data) {
  return `<!-- reviewer-assign:${JSON.stringify(data)} -->`;
}

// Reads every assignment note the workflow left on a PR, oldest first.
function parseAssignments(comments = []) {
  const found = [];
  for (const comment of comments) {
    if (comment.user?.login !== 'github-actions[bot]') continue;
    for (const match of comment.body?.matchAll(MARKER) || []) {
      try {
        // The note is written before the comment exists, so the comment's own time is the real "asked at".
        const data = JSON.parse(match[1]);
        found.push({ ...data, time: comment.created_at || data.time });
      } catch {
        // Ignore a damaged note.
      }
    }
  }
  return found.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

// GitHub logins are case-insensitive, so load and history are keyed by the lower-case login.
function loginKey(login) {
  return String(login).toLowerCase();
}

function sameLogin(a, b) {
  return loginKey(a) === loginKey(b);
}

// Picks the reviewer with the fewest open PRs, then the one who was assigned longest ago.
function pickReviewer({ reviewers, author, exclude = [], load = {}, lastAssigned = {} }) {
  const options = reviewers.filter((login) =>
    !sameLogin(login, author) && !exclude.some((other) => sameLogin(other, login)));
  options.sort((a, b) =>
    (load[loginKey(a)] || 0) - (load[loginKey(b)] || 0)
    || (lastAssigned[loginKey(a)] || 0) - (lastAssigned[loginKey(b)] || 0)
    || a.localeCompare(b));
  return options[0] || null;
}

// A review counts when the assigned student reviewed the latest commit, or commented, after being asked.
function hasResponded({ login, since, headSha, reviews = [], comments = [] }) {
  const after = (time) => Date.parse(time) > Date.parse(since);
  return reviews.some((item) => sameLogin(item.user?.login, login) && after(item.submitted_at)
      && (!headSha || item.commit_id === headSha))
    || comments.some((item) => sameLogin(item.user?.login, login) && after(item.created_at));
}

// Line comments made on the newest commit. A reply in an old thread can report the newest commit_id,
// so original_commit_id (the commit the thread started on) is the one to trust.
function commentsOnHead(reviewComments = [], headSha) {
  return reviewComments.filter((item) => (item.original_commit_id || item.commit_id) === headSha);
}

function isOverdue({ assignedAt, now, hours }) {
  return now - Date.parse(assignedAt) >= hours * HOUR;
}

module.exports = { marker, parseAssignments, pickReviewer, hasResponded, commentsOnHead, isOverdue, sameLogin, loginKey };
