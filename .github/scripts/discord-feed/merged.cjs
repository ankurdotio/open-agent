'use strict';

const { isFirstMerge, isStudentMerge, mergedMessage } = require('./lib.cjs');
const { listMergedPulls, postToDiscord } = require('./discord.cjs');

module.exports = async function run({ github, context, core }) {
  const pull = context.payload.pull_request;
  // Only merged PRs are news. Closed-unmerged PRs stay on GitHub.
  if (context.payload.action !== 'closed' || !isStudentMerge(pull)) return;
  const firstTime = isFirstMerge(pull, await listMergedPulls(github, context));
  await postToDiscord(mergedMessage(pull, { firstTime }), { core });
};
