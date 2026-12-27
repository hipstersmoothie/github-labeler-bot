import {
  Bot,
  ChatMessage,
  Conversation,
  IncomingChatPreference,
  Labeler,
} from "@skyware/bot";
import dedent from "dedent";
import { to } from "await-to-js";
import { octokit } from "./octokit.js";
import { hasContributed } from "./github.js";
import {
  type AccountCheck,
  checkGithubAccount,
  findClaimedUsername,
  parseGithubUsername,
  SUCCESS_MESSAGE,
} from "./verify.js";
import {
  addUserLabel,
  clearUserLabels,
  getStoredSession,
  removeUserLabel,
  setStoredSession,
} from "./label-server.js";
import { COUNT_COMMITS, DID, HANDLE } from "./constants.js";

const log = (msg: string, ...args: unknown[]) =>
  console.log(`[${new Date().toISOString()}] ${msg}`, ...args);

const bot = new Bot({
  emitChatEvents: true,
});

let session = await getStoredSession();

if (session) {
  try {
    await bot.resumeSession({
      accessJwt: session.accessJwt,
      refreshJwt: session.refreshJwt,
      active: true,
      did: DID as `did:${string}:${string}`,
      handle: HANDLE,
    });
    log("Session resumed for", HANDLE);
  } catch (err) {
    log("Failed to resume session, will login fresh:", err);
    session = null;
  }
}

if (!session) {
  log("Logging in as", HANDLE);
  const session = await bot.login({
    identifier: process.env.DID!,
    password: process.env.LABELER_PASSWORD!,
  });

  await setStoredSession(session);
  log("Logged in successfully");
}

await bot.setChatPreference(IncomingChatPreference.All);
log("Bot ready, chat events enabled");

bot.on("error", (err) => {
  console.error(`[${new Date().toISOString()}] Bot error (may be transient):`, err);
});

bot.on("like", async ({ subject, user }) => {
  // We only care if the user liked the labeler
  if (subject instanceof Labeler !== true) {
    return;
  }

  log("Labeler liked by", user.did);

  const [err, conversation] = await to(
    bot.getConversationForMembers([user.did])
  );

  if (err) {
    log("Error getting conversation for like:", err);
    return;
  }

  await conversation.sendMessage({
    text: dedent`
      Hello! Let's onboard you to the GitHub labeler bot!

      This bot lets you add labels for repos you are a contributor to. You can add up to 4.

      First let's verify your GitHub account. For this to work you must list your Bluesky handle in your GitHub profile.

      Send your GitHub username in this format:

      github: your-username
    `,
  });
});

function getCheckFailureMessage(
  check: Exclude<AccountCheck, { status: "verified" }>
) {
  switch (check.status) {
    case "github-error":
      return "Something went wrong getting your social accounts. Please try again.";
    case "no-bluesky":
      return dedent`
        You must list your Bluesky handle in your GitHub profile.

        When you edit your profile, make sure to use the special Bluesky field!
      `;
    case "profile-error":
      return "Couldn't find your Bluesky profile.";
    case "mismatch":
      return "The account you're sending the message from is not the same as the account listed in your GitHub profile.";
  }
}

/** Check that the sender owns the GitHub account, and tell them if they don't */
async function confirmGithubAccount(
  username: string,
  message: ChatMessage,
  conversation: Conversation
) {
  const check = await checkGithubAccount(bot, username, message.senderDid);

  if (check.status === "verified") {
    return true;
  }

  log("GitHub check failed for", message.senderDid, "as", username, check);
  await conversation.sendMessage({ text: getCheckFailureMessage(check) });
  return false;
}

async function verifyUser(message: ChatMessage, conversation: Conversation) {
  const username = parseGithubUsername(message.text);
  log("Verifying GitHub user:", username, "from", message.senderDid);

  if (!username) {
    await conversation.sendMessage({
      text: "You must provide a valid GitHub username.",
    });
    return;
  }

  if (!(await confirmGithubAccount(username, message, conversation))) {
    return;
  }

  log("Verified", username, "->", message.senderDid);
  await conversation.sendMessage({
    text: dedent`
      ${SUCCESS_MESSAGE}

      To link github repo send a message like the following. We will confirm you are a collaborator on the repo.

      repo: your-username/your-repo

      > Note: Only public repos are supported for now.
    `,
  });
}

async function addRepoLabelForUser(
  message: ChatMessage,
  conversation: Conversation
) {
  const githubUsername = await findClaimedUsername(conversation, {
    botDid: DID,
    userDid: message.senderDid,
  });
  log("Adding repo label for", message.senderDid, "github:", githubUsername);

  if (!githubUsername) {
    await conversation.sendMessage({
      text: 'Could not find your GitHub username. Please send "github: your-username" first.',
    });
    return;
  }

  // The username comes from the chat history, so check that it's really theirs
  if (!(await confirmGithubAccount(githubUsername, message, conversation))) {
    return;
  }

  const input = (message.text.split(":")[1] || "").trim();
  const [org, repo] = input.split("/");

  if (!org) {
    await conversation.sendMessage({
      text: "Could not find the org name in the provided slug. Please try again.",
    });
    return;
  }

  if (!repo) {
    await conversation.sendMessage({
      text: "Could not find the repo name in the provided slug. Please try again.",
    });
    return;
  }

  const [repoErr, targetRepo] = await to(
    octokit.repos.get({
      owner: org,
      repo,
    })
  );

  // Our token might be able to see private repos, don't reveal that they exist
  if (
    repoErr
      ? "status" in repoErr && repoErr.status === 404
      : targetRepo.data.private
  ) {
    log("Repo not found or private:", input);
    await conversation.sendMessage({
      text: `Could not find the repo ${input}. Check the spelling, and that the repo is public.`,
    });
    return;
  }

  if (repoErr) {
    log("GitHub repo fetch error for", input, repoErr);
    await conversation.sendMessage({
      text: dedent`
          Something went wrong. ${repoErr.message}
        `,
    });
    return;
  }

  // The repo might have been renamed. repos.get follows the redirect but search
  // doesn't, so use the current name from here on.
  const repoName = targetRepo.data.full_name;

  const [searchErr, contributed] = await to(
    hasContributed(targetRepo.data, githubUsername)
  );

  if (searchErr) {
    log("GitHub contribution check error for", repoName, searchErr);

    if ("status" in searchErr && searchErr.status === 422) {
      await conversation.sendMessage({
        text: `GitHub wouldn't let us search for PRs by ${githubUsername}. Check that your GitHub profile is public and send "github: your-username" again.`,
      });
      return;
    }

    await conversation.sendMessage({
      text: dedent`
        Something went wrong searching GitHub for merged PRs. Please try again.
      `,
    });
    return;
  }

  if (!contributed) {
    log("No contributions found for", githubUsername, "on", repoName);
    await conversation.sendMessage({
      text: COUNT_COMMITS
        ? "We couldn't find any merged PRs or commits by you in the repo so we cannot add the label. Commits must be on the default branch and linked to your GitHub account."
        : "You have not merged any PRs to the repo so we cannot add the label.",
    });
    return;
  }

  const didAdd = await addUserLabel(message.senderDid, {
    name: repoName,
    description: dedent`
        ${targetRepo?.data.description || ""}
        ${targetRepo.data.html_url}
      `,
  });

  if (didAdd) {
    log("Added label", repoName, "for", message.senderDid);
    const isOwner =
      targetRepo.data.owner.login.toLowerCase() === githubUsername.toLowerCase();
    const ownership = isOwner ? "You own" : "You contributed to";
    await conversation.sendMessage({
      text: dedent`
        Success! ${ownership} ${repoName}. And qualified for the label.
        
        > Note: It can take a few minutes for the label to be appear.
      `,
    });
  } else {
    log("Label limit reached for", message.senderDid, "- already has 4 labels");
    await conversation.sendMessage({
      text: dedent`
        You're at the limit of 4 labels! Send "remove: your-username/your-repo" to remove one, or /reset to clear them all.

        > Note: Really only 2 labels looks aesthetically pleasing, don't flex too hard.
      `,
    });
  }
}

async function removeRepoLabelForUser(
  message: ChatMessage,
  conversation: Conversation
) {
  const repoName = (message.text.split(":")[1] || "").trim();

  if (!repoName) {
    await conversation.sendMessage({
      text: 'Which repo? Send "remove: your-username/your-repo".',
    });
    return;
  }

  log("Removing label", repoName, "for", message.senderDid);
  const result = await removeUserLabel(message.senderDid, repoName);

  if (result.status === "removed") {
    await conversation.sendMessage({
      text: `Removed the label for ${result.name}. It may take a few minutes for the change to be reflected.`,
    });
  } else if (result.status === "not-found") {
    await conversation.sendMessage({
      text: result.names.length
        ? `You don't have a label for ${repoName}. Your labels: ${result.names.join(", ")}`
        : "You don't have any labels to remove.",
    });
  } else {
    await conversation.sendMessage({
      text: "Something went wrong removing the label. Please try again.",
    });
  }
}

bot.on("message", async (message: ChatMessage) => {
  log("Message from", message.senderDid, ":", message.text);

  const [err, conversation] = await to(
    bot.getConversationForMembers([message.senderDid])
  );

  if (err) {
    log("Error getting conversation:", err);
    return;
  }

  if (message.text.match(/^github:/i)) {
    await verifyUser(message, conversation);
  } else if (message.text.match(/^repo:/i)) {
    await addRepoLabelForUser(message, conversation);
  } else if (message.text.match(/^remove:/i)) {
    await removeRepoLabelForUser(message, conversation);
  } else if (message.text.trim().match(/^\/reset$/i)) {
    log("Resetting labels for", message.senderDid);
    await clearUserLabels(message.senderDid);
    await conversation.sendMessage({
      text: "All labels have been cleared! It may take a few minutes for the changes to be reflected.",
    });
  } else {
    await conversation.sendMessage(
      {
        text: dedent`
          These are the commands you can use:

          - "github: your-username" to verify your GitHub account
          - "repo: your-username/your-repo" to add a label to your repo
          - "remove: your-username/your-repo" to remove a repo's label
          - "/reset" to clear all labels
          - "/help" to see these commands

          If you want to see the source code or fix a bug check out the repo: https://github.com/hipstersmoothie/github-labeler-bot
        `,
      },
      { resolveFacets: false }
    );
  }
});
