interface LabelRow {
  val: string;
  neg: boolean | number;
}

interface Definition {
  identifier: string;
  locales: { name: string }[];
}

/** Get the identifiers that still apply after replaying a user's label history */
export function getActiveLabels(rows: LabelRow[]) {
  return rows.reduce((set, label) => {
    if (!label.neg) set.add(label.val);
    else set.delete(label.val);
    return set;
  }, new Set<string>());
}

/**
 * Find which of a user's labels is for a repo.
 *
 * Matches on the name in the label's definition, as different repos can map to
 * similar identifiers.
 */
export function findRepoLabel(
  repoName: string,
  activeLabels: Set<string>,
  definitions: Definition[]
) {
  const labels = [...activeLabels].map((identifier) => ({
    identifier,
    name:
      definitions.find((d) => d.identifier === identifier)?.locales[0]?.name ??
      identifier,
  }));

  return {
    match: labels.find((l) => l.name.toLowerCase() === repoName.toLowerCase()),
    names: labels.map((l) => l.name),
  };
}
