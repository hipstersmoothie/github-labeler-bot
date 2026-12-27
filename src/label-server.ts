import {
  getLabelerLabelDefinitions,
  setLabelerLabelDefinitions,
} from "@skyware/labeler/scripts";
import { DID, PORT, MAXLABELS, SIGNING_KEY } from "./constants.js";
import { LabelerServer } from "@skyware/labeler";
import { resolveIdentifier } from "./identifier.js";
import { findRepoLabel, getActiveLabels } from "./user-labels.js";

const log = (msg: string, ...args: unknown[]) =>
  console.log(`[${new Date().toISOString()}] [labeler] ${msg}`, ...args);

const server = new LabelerServer({
  did: DID,
  signingKey: SIGNING_KEY,
  dbPath: process.env.DB_PATH,
});

server.app.listen({ port: PORT, host: "::" }, (error, address) => {
  if (error) {
    log("Failed to start:", error);
  } else {
    log("Listening on", address);
  }
});

const credentials = {
  identifier: DID,
  password: process.env.LABELER_PASSWORD!,
};

interface Label {
  name: string;
  description: string;
}

/** Make sure a repo has a label definition, and get its identifier */
async function createLabel({ name, description }: Label) {
  const currentLabels = (await getLabelerLabelDefinitions(credentials)) || [];

  const { identifier, exists } = resolveIdentifier(name, currentLabels);

  if (exists) {
    log("Label already exists:", identifier);
    return identifier;
  }

  await setLabelerLabelDefinitions(credentials, [
    ...currentLabels,
    {
      identifier,
      severity: "inform",
      blurs: "none",
      defaultSetting: "warn",
      adultOnly: false,
      locales: [{ lang: "en", description, name }],
    },
  ]);
  log("Created label definition:", identifier);
  return identifier;
}

async function getUserLabels(did: string) {
  const result = await server.db.execute({
    sql: "SELECT * FROM labels WHERE uri = ?",
    args: [did],
  });

  return getActiveLabels(
    result.rows as unknown as Parameters<typeof getActiveLabels>[0]
  );
}

export const addUserLabel = async (did: string, label: Label) => {
  const labels = await getUserLabels(did);
  const identifier = await createLabel(label);

  try {
    if (labels.size < MAXLABELS) {
      await server.createLabel({ uri: did, val: identifier });
      log("Labeled", did, "->", identifier, `(${labels.size + 1}/${MAXLABELS})`);
      return true;
    }
    log("Label limit reached for", did, "- current labels:", labels.size);
  } catch (err) {
    log("Failed to add label:", err);
  }

  return false;
};

export const clearUserLabels = async (did: string) => {
  const labels = await getUserLabels(did);

  try {
    await server.createLabels({ uri: did }, { negate: [...labels] });
    log("Cleared", labels.size, "labels for", did);
  } catch (err) {
    log("Failed to clear labels:", err);
  }
};

export type RemoveResult =
  | { status: "removed"; name: string }
  | { status: "not-found"; names: string[] }
  | { status: "error" };

export const removeUserLabel = async (
  did: string,
  repoName: string
): Promise<RemoveResult> => {
  try {
    const labels = await getUserLabels(did);
    const definitions = (await getLabelerLabelDefinitions(credentials)) || [];
    const { match, names } = findRepoLabel(repoName, labels, definitions);

    if (!match) {
      return { status: "not-found", names };
    }

    await server.createLabels({ uri: did }, { negate: [match.identifier] });
    log("Removed", match.identifier, "from", did);
    return { status: "removed", name: match.name };
  } catch (err) {
    log("Failed to remove label:", err);
    return { status: "error" };
  }
};

interface Session {
  accessJwt: string;
  refreshJwt: string;
}

export const getStoredSession = async (): Promise<Session | null> => {
  // initialize session table if it doesn't exist
  await server.db.execute(
    `CREATE TABLE IF NOT EXISTS session (uri TEXT PRIMARY KEY, accessJwt TEXT, refreshJwt TEXT)`
  );

  // TODO: https://github.com/skyware-js/bot/issues/16
  return null;
  // return server.db
  //   .prepare<string[]>(`SELECT * FROM session WHERE uri = ?`)
  //   .get(DID) as unknown as Session | null;
};

export const setStoredSession = async (session: Session) => {
  await server.db.execute({
    sql: `INSERT OR REPLACE INTO session (uri, accessJwt, refreshJwt) VALUES (?, ?, ?)`,
    args: [DID, session.accessJwt, session.refreshJwt],
  });
};
