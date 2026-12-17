'use strict';

module.exports = Object.freeze({
  // How many contributors the weekly leaderboard shows. Raise to 10 when more students are merging.
  leaderboardSize: 5,
  // Maintainers are thanked elsewhere; their PRs are not posted or ranked.
  maintainers: ['ankurdotio'],
  // GitHub logins of students who asked not to be named on Discord.
  // Their merged PRs are still celebrated, without a name, and they are left off the leaderboard.
  optOut: [],
  // The name and color the webhook posts with.
  botName: 'Open Agent',
  colors: {
    merged: 0x2ea043,
    firstTime: 0xf2c94c,
    release: 0x8250df,
    leaderboard: 0x1f6feb,
  },
});
