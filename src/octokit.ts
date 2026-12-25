import { Octokit } from "@octokit/rest";
import { throttling } from "@octokit/plugin-throttling";
import { retry } from "@octokit/plugin-retry";

const MyOctokit = Octokit.plugin(throttling).plugin(retry);

export const octokit = new MyOctokit({
  auth: process.env.GITHUB_TOKEN!,
  throttle: {
    onRateLimit: (retryAfter, options, octokit, retryCount) => {
      octokit.log.warn(
        `Request quota exhausted for request ${options.method} ${options.url}`
      );

      if (retryCount < 1) {
        // only retries once
        octokit.log.info(`Retrying after ${retryAfter} seconds!`);
        return true;
      }
    },
    onSecondaryRateLimit: (_retryAfter, options, octokit) => {
      // does not retry, only logs a warning
      octokit.log.warn(
        `SecondaryRateLimit detected for request ${options.method} ${options.url}`
      );
    },
  },
});

// Used when GitHub rejects GITHUB_TOKEN. Everything the bot reads is public, so
// it can keep working (at a lower rate limit) until the token is replaced.
const unauthenticatedOctokit = new MyOctokit({
  throttle: {
    // Fail straight away, the unauthenticated quota can take an hour to reset
    onRateLimit: () => false,
    onSecondaryRateLimit: () => false,
  },
});

octokit.hook.wrap("request", async (request, options) => {
  try {
    return await request(options);
  } catch (err) {
    const status = (err as { status?: number }).status;

    if (status !== 401 || options.method !== "GET") {
      throw err;
    }

    octokit.log.error(
      "GitHub rejected GITHUB_TOKEN, it has probably expired or been revoked. Falling back to unauthenticated requests until it is replaced."
    );

    // options.request.hook points back at this client, so it has to be dropped
    // or the retry would be sent with the same bad token
    const { hook: _hook, ...requestOptions } = options.request ?? {};
    return unauthenticatedOctokit.request({
      ...options,
      request: requestOptions,
    });
  }
});
