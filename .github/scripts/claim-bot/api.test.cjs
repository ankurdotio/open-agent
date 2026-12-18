'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi } = require('./api.cjs');

test('merged PR count uses a non-reserved GraphQL variable for the repository and author search', async () => {
  const github = {
    graphql: async (document, variables) => {
      assert.equal(Object.hasOwn(variables, 'query'), false);
      assert.match(document, /search\(query: \$search,/);
      assert.deepEqual(variables, {
        search: 'repo:owner/repo is:pr is:merged author:student',
      });
      return { search: { issueCount: 2 } };
    },
  };
  const api = createApi(github, { repo: { owner: 'owner', repo: 'repo' } });

  assert.equal(await api.mergedPullCount('student'), 2);
});
