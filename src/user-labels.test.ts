import assert from "node:assert/strict";
import { test } from "node:test";
import { findRepoLabel, getActiveLabels } from "./user-labels.js";

const definitions = [
  { identifier: "foo-bar-baz", locales: [{ name: "foo/bar-baz" }] },
  { identifier: "foo-bar-baz-abcdefgh", locales: [{ name: "foo-bar/baz" }] },
];

test("only includes labels that haven't been removed", () => {
  assert.deepEqual(
    getActiveLabels([
      { val: "a", neg: 0 },
      { val: "b", neg: 0 },
      { val: "a", neg: 1 },
      { val: "c", neg: 0 },
      { val: "c", neg: 1 },
      { val: "c", neg: 0 },
    ]),
    new Set(["b", "c"])
  );
});

test("finds the label for a repo, ignoring case", () => {
  const active = new Set(["foo-bar-baz", "foo-bar-baz-abcdefgh"]);

  assert.equal(
    findRepoLabel("Foo/Bar-Baz", active, definitions).match?.identifier,
    "foo-bar-baz"
  );
  assert.equal(
    findRepoLabel("foo-bar/baz", active, definitions).match?.identifier,
    "foo-bar-baz-abcdefgh"
  );
});

test("doesn't match a similar repo or a label the user doesn't have", () => {
  const active = new Set(["foo-bar-baz"]);

  assert.deepEqual(findRepoLabel("foo-bar/baz", active, definitions), {
    match: undefined,
    names: ["foo/bar-baz"],
  });
});
