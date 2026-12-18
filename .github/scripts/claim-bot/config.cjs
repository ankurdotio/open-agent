'use strict';

module.exports = Object.freeze({
  maintainers: ['ankurdotio'],
  claimHours: 48,
  warnAfterHours: 36,
  staleReviewHours: 48,
  staleReviewWarnHours: 12,
  reclaimCooldownHours: 48,
  maxActiveClaims: 1,
  // The fewest merged PRs a student needs to claim an issue with this label.
  levels: {
    'good first issue': 0,
    'level: medium': 1,
    'level: hard': 2,
  },
  // The most merged PRs a student may have to claim an issue with this label.
  maxMergedForLevel: {
    'good first issue': 0,
  },
  // When true, /claim must be followed in the same comment by a note saying what the student will build.
  requireClaimNote: false,
  minClaimNoteLength: 30,
  timeZone: 'Asia/Kolkata',
  labels: {
    available: 'status: available',
    claimed: 'status: claimed',
    inReview: 'status: in review',
    needsClaim: 'needs-claim',
    peerApproved: 'peer-approved',
  },
});
