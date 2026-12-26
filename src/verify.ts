import { type Bot, ChatMessage, type Conversation } from "@skyware/bot";
import { octokit } from "./octokit.js";

export const SUCCESS_MESSAGE = "Success! We've verified your GitHub account.";

export function parseGithubUsername(text: string) {
  return text.match(/^github:\s*([\w-]+)\s*$/i)?.[1];
}

/**
 * Find the GitHub username a user last verified with.
 *
 * Messages are written by the user, so this is only a claim. Always check it
 * with `checkGithubAccount` before acting on it.
 */
export async function findClaimedUsername(
  conversation: Pick<Conversation, "getMessages">,
  { botDid, userDid }: { botDid: string; userDid: string }
) {
  let cursor: string | undefined;
  let foundConfirmation = false;

  do {
    // Messages are sorted newest to oldest
    const page = await conversation.getMessages(cursor);

    for (const message of page.messages) {
      if (!(message instanceof ChatMessage)) continue;

      if (!foundConfirmation) {
        // Only trust confirmations that we sent
        foundConfirmation =
          message.senderDid === botDid &&
          message.text.startsWith(SUCCESS_MESSAGE);
      } else if (message.senderDid === userDid) {
        const username = parseGithubUsername(message.text);
        if (username) return username;
      }
    }

    cursor = page.cursor;
  } while (cursor);

  return undefined;
}

export type AccountCheck =
  | { status: "verified" }
  | { status: "github-error"; error: unknown }
  | { status: "no-bluesky" }
  | { status: "profile-error"; error: unknown }
  | { status: "mismatch"; did: string };

/** Check that a GitHub profile lists the Bluesky account with the given DID */
export async function checkGithubAccount(
  bot: Pick<Bot, "getProfile">,
  username: string,
  did: string
): Promise<AccountCheck> {
  let url: string | undefined;

  try {
    const socials = await octokit.users.listSocialAccountsForUser({ username });
    url = socials.data.find((a) => a.provider === "bluesky")?.url;
  } catch (error) {
    return { status: "github-error", error };
  }

  if (!url) {
    return { status: "no-bluesky" };
  }

  try {
    const profile = await bot.getProfile(
      url.replace("https://bsky.app/profile/", "")
    );

    return profile.did === did
      ? { status: "verified" }
      : { status: "mismatch", did: profile.did };
  } catch (error) {
    return { status: "profile-error", error };
  }
}
