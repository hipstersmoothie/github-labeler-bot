import { createHash } from "node:crypto";

const numbers = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
];

interface Definition {
  identifier: string;
  locales: { name: string }[];
}

function getIdentifier(name: string) {
  // GitHub allows [A-Za-z0-9_.-]+ but bsky only supports ^[a-z-]+$
  return name
    .toLowerCase()
    .replace(/[/_.]/g, "-")
    .replace(/\d/g, (digit) => numbers[Number(digit)]!);
}

function getSuffix(value: string) {
  const hash = createHash("sha256").update(value).digest();
  return [...hash.subarray(0, 8)]
    .map((byte) => String.fromCharCode(97 + (byte % 26)))
    .join("");
}

/**
 * Get the label identifier for a repo.
 *
 * Different repos can map to the same identifier, e.g. "foo/bar-baz" and
 * "foo-bar/baz". If another repo already has it a suffix is added, otherwise
 * the user would get the other repo's label.
 */
export function resolveIdentifier(name: string, definitions: Definition[]) {
  const isSameRepo = (definition: Definition) =>
    definition.locales.some(
      (locale) => locale.name.toLowerCase() === name.toLowerCase()
    );

  const base = getIdentifier(name);
  let identifier = base;

  for (let attempt = 0; ; attempt++) {
    const existing = definitions.find((d) => d.identifier === identifier);

    if (!existing || isSameRepo(existing)) {
      return { identifier, exists: Boolean(existing) };
    }

    identifier = `${base}-${getSuffix(`${name.toLowerCase()}#${attempt}`)}`;
  }
}
