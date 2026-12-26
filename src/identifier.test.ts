import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveIdentifier } from "./identifier.js";

const define = (identifier: string, name: string) => ({
  identifier,
  locales: [{ name }],
});

test("converts repo names to valid identifiers", () => {
  assert.deepEqual(resolveIdentifier("Org_1/next.js", []), {
    identifier: "org-one-next-js",
    exists: false,
  });
});

test("reuses the repo's definition, ignoring case", () => {
  const definitions = [define("vercel-next-js", "vercel/next.js")];

  assert.deepEqual(resolveIdentifier("Vercel/Next.js", definitions), {
    identifier: "vercel-next-js",
    exists: true,
  });
});

test("does not give a repo another repo's label", () => {
  const definitions = [define("vercel-next-js", "vercel/next.js")];
  const first = resolveIdentifier("vercel-next/js", definitions);

  assert.equal(first.exists, false);
  assert.match(first.identifier, /^vercel-next-js-[a-z]{8}$/);

  // Gets the same one the next time
  definitions.push(define(first.identifier, "vercel-next/js"));
  assert.deepEqual(resolveIdentifier("vercel-next/js", definitions), {
    identifier: first.identifier,
    exists: true,
  });
});
