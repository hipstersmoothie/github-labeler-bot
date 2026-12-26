import { COUNT_COMMITS } from "./constants.js";
import { octokit } from "./octokit.js";

interface Repo {
  name: string;
  full_name: string;
  owner: { login: string };
}

/** Check if a user is the author of a commit on a repo's default branch */
async function hasCommitted(repo: Repo, username: string) {
  try {
    const commits = await octokit.repos.listCommits({
      owner: repo.owner.login,
      repo: repo.name,
      author: username,
      per_page: 1,
    });

    // The author filter also accepts emails, so check the account matches
    return commits.data.some(
      (c) => c.author?.login?.toLowerCase() === username.toLowerCase()
    );
  } catch (err) {
    // GitHub responds with a 409 if the repo has no commits
    if ((err as { status?: number }).status === 409) {
      return false;
    }
    throw err;
  }
}

/**
 * Check if a user has a merged PR in, or is a top contributor to, a repo.
 * With countCommits, a single commit on the default branch is enough.
 */
export async function hasContributed(
  repo: Repo,
  username: string,
  countCommits = COUNT_COMMITS
) {
  const mergedPrs = await octokit.search.issuesAndPullRequests({
    // Some token types get a 422 if the query doesn't include is:pull-request
    q: `repo:${repo.full_name} author:${username} is:pull-request is:merged`,
  });

  if (mergedPrs.data.items.length > 0) {
    return true;
  }

  if (countCommits && (await hasCommitted(repo, username))) {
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
  return (contributors.data || []).some(
    (c) => c.login?.toLowerCase() === username.toLowerCase()
  );
}
