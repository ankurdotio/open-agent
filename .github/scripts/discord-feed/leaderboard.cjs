'use strict';

const { leaderboardMessage } = require('./lib.cjs');
const { listMergedPulls, postToDiscord } = require('./discord.cjs');

module.exports = async function run({ github, context, core }) {
  const message = leaderboardMessage(await listMergedPulls(github, context));
  if (!message) {
    core.notice('No merged student PRs yet, so no leaderboard was posted.');
    return;
  }
  await postToDiscord(message, { core });
};
