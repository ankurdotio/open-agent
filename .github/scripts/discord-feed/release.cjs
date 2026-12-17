'use strict';

const { mergesBetween, releaseMessage } = require('./lib.cjs');
const { listMergedPulls, postToDiscord } = require('./discord.cjs');

module.exports = async function run({ github, context, core }) {
  const release = context.payload.release;
  if (!release || release.draft) return;
  const { owner, repo } = context.repo;
  const releases = await github.paginate(github.rest.repos.listReleases, { owner, repo, per_page: 100 });
  const previous = releases
    .filter((item) => !item.draft && item.id !== release.id && item.published_at
      && Date.parse(item.published_at) < Date.parse(release.published_at))
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0];
  const merged = mergesBetween(await listMergedPulls(github, context), previous?.published_at, release.published_at);
  await postToDiscord(releaseMessage(release, merged), { core });
};
