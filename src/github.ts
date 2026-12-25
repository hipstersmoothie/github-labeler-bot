import { octokit } from "./octokit.js";

interface Repo {
  name: string;
  full_name: string;
  owner: { login: string };
}

/** Check if a user has a merged PR in, or is a top contributor to, a repo */
export async function hasContributed(repo: Repo, username: string) {
  const mergedPrs = await octokit.search.issuesAndPullRequests({
    // Some token types get a 422 if the query doesn't include is:pull-request
    q: `repo:${repo.full_name} author:${username} is:pull-request is:merged`,
  });

  if (mergedPrs.data.items.length > 0) {
    return true;
  }

  // As a last ditch effort, check if the user is a contributor to the repo via the public API
  // We don't use the public API otherwise because there is no filtering.
  const contributors = await octokit.repos.listContributors({
    owner: repo.owner.login,
    repo: repo.name,
    per_page: 100,
  });

  // GitHub responds with an empty body if the repo has no commits
  return (contributors.data || []).some((c) => c.login === username);
}
