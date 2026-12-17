'use strict';

const config = require('./config.cjs');

const MEDALS = ['🥇', '🥈', '🥉'];

function sameLogin(a = '', b = '') {
  return a.toLowerCase() === b.toLowerCase();
}

function isListed(list, login) {
  return list.some((item) => sameLogin(item, login));
}

function isBot(user) {
  return !user || user.type === 'Bot' || /\[bot\]$/i.test(user.login || '');
}

// A student contribution: merged, not by a maintainer or a bot.
function isStudentMerge(pull, settings = config) {
  return Boolean(pull?.merged_at) && !isBot(pull.user) && !isListed(settings.maintainers, pull.user.login);
}

function isOptedOut(login, settings = config) {
  return isListed(settings.optOut, login);
}

// True when no other student PR by this author was merged before this one.
function isFirstMerge(pull, mergedPulls) {
  const mergedAt = Date.parse(pull.merged_at);
  return !mergedPulls.some((other) => {
    if (other.number === pull.number || !other.merged_at || !sameLogin(other.user?.login, pull.user.login)) return false;
    const otherAt = Date.parse(other.merged_at);
    // Equal merge times: the lower PR number counts as first.
    return otherAt < mergedAt || (otherAt === mergedAt && other.number < pull.number);
  });
}

function truncate(text = '', max = 200) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

// Stop student-written text from turning into Discord formatting or links.
function escapeMarkdown(text = '') {
  return String(text).replace(/([\\`*_~|>[\]#])/g, '\\$1');
}

function profileLink(login) {
  return `[${escapeMarkdown(login)}](https://github.com/${encodeURIComponent(login)})`;
}

function basePayload(embed, settings = config) {
  return {
    username: settings.botName,
    // Never ping anyone, even if a PR title contains @everyone or a role mention.
    allowed_mentions: { parse: [] },
    embeds: [embed],
  };
}

function mergedMessage(pull, { firstTime = false } = {}, settings = config) {
  const login = pull.user.login;
  const hidden = isOptedOut(login, settings);
  const who = hidden ? 'A Cohort 3 contributor' : profileLink(login);
  const lines = firstTime
    ? [`🎉 ${who} just got their **first PR merged**. Welcome to the contributors!`]
    : [`✅ ${who} just got a PR merged.`];
  // A title can name its author, so it is left out for students who opted out.
  if (!hidden) lines.push('', `**${escapeMarkdown(truncate(pull.title, 200))}**`);
  const embed = {
    title: firstTime ? 'First contribution merged' : 'PR merged',
    description: lines.join('\n'),
    color: firstTime ? settings.colors.firstTime : settings.colors.merged,
    timestamp: pull.merged_at,
  };
  // The PR page shows the author, so leave the link out for students who opted out.
  if (!hidden) embed.url = pull.html_url;
  if (!hidden && pull.user.avatar_url) embed.thumbnail = { url: pull.user.avatar_url };
  return basePayload(embed, settings);
}

// Student merges after `since` (exclusive) and up to `until` (inclusive).
function mergesBetween(mergedPulls, since, until, settings = config) {
  const from = since ? Date.parse(since) : -Infinity;
  const to = until ? Date.parse(until) : Infinity;
  return mergedPulls.filter((pull) => {
    if (!isStudentMerge(pull, settings)) return false;
    const at = Date.parse(pull.merged_at);
    return at > from && at <= to;
  });
}

function releaseMessage(release, mergedSinceLast, settings = config) {
  const named = [...new Set(mergedSinceLast
    .map((pull) => pull.user.login)
    .filter((login) => !isOptedOut(login, settings)))]
    .sort((a, b) => a.localeCompare(b));
  const people = new Set(mergedSinceLast.map((pull) => pull.user.login.toLowerCase())).size;
  const name = escapeMarkdown(truncate(release.name || release.tag_name, 200));
  const lines = [`🚀 **${name}** is out!`];
  if (mergedSinceLast.length > 0) {
    const prs = mergedSinceLast.length === 1 ? '1 merged PR' : `${mergedSinceLast.length} merged PRs`;
    const from = people === 1 ? '1 contributor' : `${people} contributors`;
    lines.push('', `Since the last release, ${from} got ${prs}.`);
    if (named.length > 0) {
      const shown = named.slice(0, 30).map(profileLink);
      const more = named.length - shown.length;
      lines.push(`Thank you ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}${named.length < people ? ', and everyone else who helped' : ''}!`);
    } else {
      lines.push('Thank you to everyone who contributed!');
    }
  }
  return basePayload({
    title: `Release ${truncate(release.tag_name, 100)}`,
    url: release.html_url,
    description: lines.join('\n'),
    color: settings.colors.release,
    timestamp: release.published_at || undefined,
  }, settings);
}

// Top contributors by merged PRs. Ties go to whoever reached the count first.
function rankContributors(mergedPulls, settings = config) {
  const byLogin = new Map();
  for (const pull of mergedPulls) {
    if (!isStudentMerge(pull, settings) || isOptedOut(pull.user.login, settings)) continue;
    const key = pull.user.login.toLowerCase();
    const entry = byLogin.get(key) || { login: pull.user.login, count: 0, lastMergedAt: 0 };
    entry.count += 1;
    entry.lastMergedAt = Math.max(entry.lastMergedAt, Date.parse(pull.merged_at));
    byLogin.set(key, entry);
  }
  return [...byLogin.values()]
    .sort((a, b) => b.count - a.count || a.lastMergedAt - b.lastMergedAt || a.login.localeCompare(b.login))
    .slice(0, settings.leaderboardSize);
}

// Returns null when there is nothing worth posting, so an empty board is never shown.
function leaderboardMessage(mergedPulls, { now = new Date(), days = 7 } = {}, settings = config) {
  const top = rankContributors(mergedPulls, settings);
  if (top.length === 0) return null;
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
  const recent = mergesBetween(mergedPulls, since, now.toISOString(), settings).length;
  const lines = top.map((entry, index) => {
    const place = MEDALS[index] || `**${index + 1}.**`;
    const prs = entry.count === 1 ? '1 merged PR' : `${entry.count} merged PRs`;
    return `${place} ${profileLink(entry.login)} · ${prs}`;
  });
  if (recent > 0) {
    lines.push('', `🔥 ${recent === 1 ? '1 PR' : `${recent} PRs`} merged in the last ${days} days.`);
  }
  lines.push('', 'Grab a `status: available` issue and get on the board!');
  return basePayload({
    title: '🏆 Contributor leaderboard',
    description: lines.join('\n'),
    color: settings.colors.leaderboard,
    timestamp: now.toISOString(),
  }, settings);
}

module.exports = {
  escapeMarkdown,
  isFirstMerge,
  isOptedOut,
  isStudentMerge,
  leaderboardMessage,
  mergedMessage,
  mergesBetween,
  rankContributors,
  releaseMessage,
  truncate,
};
