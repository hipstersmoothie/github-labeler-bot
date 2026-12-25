import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.GITHUB_TOKEN = "test-token";
const { octokit } = await import("./octokit.js");
const { hasContributed } = await import("./github.js");

const repo = {
  name: "new-name",
  full_name: "org/new-name",
  owner: { login: "org" },
};

interface Call {
  path: string;
  query: string | null;
  authenticated: boolean;
}

let calls: Call[] = [];
let respond: (call: Call) => [status: number, body: unknown];

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  const call = {
    path: url.pathname,
    query: url.searchParams.get("q"),
    authenticated: new Headers(init?.headers).has("authorization"),
  };
  calls.push(call);

  const [status, body] = respond(call);
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
};

beforeEach(() => {
  calls = [];
});

test("retries without auth when the token is rejected", async () => {
  respond = ({ authenticated }) =>
    authenticated
      ? [401, { message: "Bad credentials" }]
      : [200, [{ provider: "bluesky", url: "https://bsky.app/profile/a" }]];

  const socials = await octokit.users.listSocialAccountsForUser({
    username: "octocat",
  });

  assert.equal(socials.data[0]?.provider, "bluesky");
  assert.deepEqual(
    calls.map((c) => c.authenticated),
    [true, false]
  );
});

test("gives up if the unauthenticated request is rejected too", async () => {
  respond = () => [401, { message: "Bad credentials" }];

  await assert.rejects(octokit.repos.get({ owner: "org", repo: "repo" }), {
    status: 401,
  });
  assert.equal(calls.length, 2);
});

test("does not retry without auth for other errors", async () => {
  respond = () => [404, { message: "Not Found" }];

  await assert.rejects(octokit.repos.get({ owner: "org", repo: "nope" }), {
    status: 404,
  });
  assert.equal(calls.length, 1);
});

test("searches for merged PRs using the repo's current name", async () => {
  respond = () => [200, { total_count: 1, items: [{}] }];

  assert.equal(await hasContributed(repo, "octocat"), true);
  assert.equal(
    calls[0]?.query,
    "repo:org/new-name author:octocat is:pull-request is:merged"
  );
});

test("falls back to the contributor list, even with a rejected token", async () => {
  respond = ({ path, authenticated }) => {
    if (!authenticated) {
      return path === "/search/issues"
        ? [200, { total_count: 0, items: [] }]
        : [200, [{ login: "octocat" }]];
    }
    return [401, { message: "Bad credentials" }];
  };

  assert.equal(await hasContributed(repo, "octocat"), true);
  assert.equal(await hasContributed(repo, "someone-else"), false);
});

// No merged PRs, not a top contributor
const respondWithCommits =
  (status: number, commits: unknown) =>
  ({ path }: Call): [number, unknown] => {
    if (path === "/search/issues") return [200, { total_count: 0, items: [] }];
    if (path === "/repos/org/new-name/commits") return [status, commits];
    return [200, []];
  };

test("counts commits by default, unless disabled", async () => {
  respond = respondWithCommits(200, [{ author: { login: "Octocat" } }]);

  assert.equal(await hasContributed(repo, "octocat", false), false);
  assert.equal(
    calls.some((c) => c.path.endsWith("/commits")),
    false
  );
  assert.equal(await hasContributed(repo, "octocat"), true);
});

test("ignores commits that aren't linked to the user's account", async () => {
  respond = respondWithCommits(200, [
    { author: null },
    { author: { login: "someone-else" } },
  ]);

  assert.equal(await hasContributed(repo, "octocat", true), false);
});

test("treats an empty repo as having no commits", async () => {
  respond = respondWithCommits(409, { message: "Git Repository is empty." });

  assert.equal(await hasContributed(repo, "octocat", true), false);
});

test("surfaces API failures instead of reporting no contributions", async () => {
  respond = ({ path }) =>
    path === "/search/issues"
      ? [200, { total_count: 0, items: [] }]
      : [403, { message: "Forbidden" }];

  await assert.rejects(hasContributed(repo, "octocat"), { status: 403 });
});
