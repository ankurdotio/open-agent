'use strict';

function createApi(github, context) {
  const { owner, repo } = context.repo;
  const paginate = (method, params) => github.paginate(method, { owner, repo, per_page: 100, ...params });

  return {
    async comments(issue_number) {
      return paginate(github.rest.issues.listComments, { issue_number });
    },
    async issue(issue_number) {
      return (await github.rest.issues.get({ owner, repo, issue_number })).data;
    },
    async openIssues() {
      return (await paginate(github.rest.issues.listForRepo, { state: 'open' }))
        .filter((issue) => !issue.pull_request);
    },
    async openPulls() {
      return paginate(github.rest.pulls.list, { state: 'open' });
    },
    async pull(issue_number) {
      return (await github.rest.pulls.get({ owner, repo, pull_number: issue_number })).data;
    },
    async reviews(pull_number) {
      return paginate(github.rest.pulls.listReviews, { pull_number });
    },
    async events(issue_number) {
      return paginate(github.rest.issues.listEvents, { issue_number });
    },
    async assignedOpenIssues(login) {
      return paginate(github.rest.issues.listForRepo, { state: 'open', assignee: login })
        .then((issues) => issues.filter((issue) => !issue.pull_request));
    },
    async mergedPullCount(login) {
      const result = await github.graphql(
        'query($search: String!) { search(query: $search, type: ISSUE, first: 1) { issueCount } }',
        { search: `repo:${owner}/${repo} is:pr is:merged author:${login}` },
      );
      return result.search.issueCount;
    },
    async comment(issue_number, body) {
      return github.rest.issues.createComment({ owner, repo, issue_number, body });
    },
    async assign(issue_number, login) {
      return github.rest.issues.addAssignees({ owner, repo, issue_number, assignees: [login] });
    },
    async unassign(issue_number, login) {
      return github.rest.issues.removeAssignees({ owner, repo, issue_number, assignees: [login] });
    },
    async setLabels(issue_number, labels) {
      return github.rest.issues.setLabels({ owner, repo, issue_number, labels });
    },
    async addLabel(issue_number, name) {
      return github.rest.issues.addLabels({ owner, repo, issue_number, labels: [name] });
    },
    async removeLabel(issue_number, name) {
      try {
        return await github.rest.issues.removeLabel({ owner, repo, issue_number, name });
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    },
    async closePull(pull_number) {
      return github.rest.pulls.update({ owner, repo, pull_number, state: 'closed' });
    },
  };
}

module.exports = { createApi };
