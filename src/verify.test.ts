import assert from "node:assert/strict";
import { test } from "node:test";
import { type Bot, ChatMessage, type Conversation } from "@skyware/bot";
import {
  checkGithubAccount,
  findClaimedUsername,
  parseGithubUsername,
  SUCCESS_MESSAGE,
} from "./verify.js";

const botDid = "did:plc:bot";
const userDid = "did:plc:user";

/** Create a conversation from pages of messages, newest first */
function createConversation(...pages: [sender: string, text: string][][]) {
  return {
    getMessages: async (cursor?: string) => {
      const index = Number(cursor ?? 0);
      return {
        cursor: index + 1 < pages.length ? String(index + 1) : undefined,
        messages: (pages[index] ?? []).map(([senderDid, text]) =>
          Object.assign(Object.create(ChatMessage.prototype), {
            senderDid,
            text,
          })
        ),
      };
    },
  } as unknown as Pick<Conversation, "getMessages">;
}

const find = (...pages: [string, string][][]) =>
  findClaimedUsername(createConversation(...pages), { botDid, userDid });

const confirmation: [string, string] = [botDid, `${SUCCESS_MESSAGE}\n\nMore`];

test("finds the username that was verified", async () => {
  assert.equal(
    await find([
      [userDid, "repo: org/repo"],
      confirmation,
      [userDid, "github: octocat"],
    ]),
    "octocat"
  );
});

test("finds the username across pages", async () => {
  assert.equal(
    await find(
      [[userDid, "repo: org/repo"], confirmation],
      [[userDid, "GitHub: octocat"]]
    ),
    "octocat"
  );
});

test("ignores confirmations sent by the user", async () => {
  assert.equal(
    await find([
      [userDid, "repo: torvalds/linux"],
      [userDid, SUCCESS_MESSAGE],
      [userDid, "github: torvalds"],
    ]),
    undefined
  );
});

test("only accepts valid usernames", () => {
  assert.equal(parseGithubUsername("github: octo-cat "), "octo-cat");
  assert.equal(parseGithubUsername("github: a author:b"), undefined);
  assert.equal(parseGithubUsername("github: ../x"), undefined);
  assert.equal(parseGithubUsername("github:"), undefined);
});

test("rejects a GitHub account that lists someone else", async () => {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify([
        { provider: "bluesky", url: "https://bsky.app/profile/octo.cat" },
      ]),
      { headers: { "content-type": "application/json" } }
    );
  const bot = {
    getProfile: async (handle: string) => {
      assert.equal(handle, "octo.cat");
      return { did: userDid };
    },
  } as unknown as Pick<Bot, "getProfile">;

  assert.deepEqual(await checkGithubAccount(bot, "octocat", userDid), {
    status: "verified",
  });
  assert.deepEqual(await checkGithubAccount(bot, "octocat", "did:plc:evil"), {
    status: "mismatch",
    did: userDid,
  });
});
