# GitHub Labeler Bot

## Architecture

- `src/label-server.ts`: Creates a server that bsky will make requests to for information about labeled content.
- `src/bot.ts`: Creates a bot that will respond to messages from users.

## Configuration

- `COUNT_COMMITS`: Accept any commit on a repo's default branch as a contribution, not just merged PRs. This covers people who push directly, and patches that a maintainer applied by hand. On by default, set to `false` to disable.

## User Setup

```
Adds labels for repositories you contribute to (max 4)

Setup Instructions:

1. Follow this labeler (hint: click the "..." menu > "Follow")
2. Subscribe to the labeler
3. Like the labeler

All steps required. #3 sends a DM to continue setup
```
