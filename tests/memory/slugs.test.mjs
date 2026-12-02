import { test } from "node:test";
import assert from "node:assert/strict";
import { assertSlug, slugify } from "../../payload/core/lib/memory/entry.mjs";

const cases = [
  ["con", "con-note"],
  ["NUL", "nul-note"],
  ["Com1", "com1-note"],
  ["lpt9", "lpt9-note"],
  ["aux.", "aux-note"],
  ["prn ", "prn-note"],
  ["console", "console"],
  ["com10", "com10"],
  ["Use pnpm.", "use-pnpm"],
  ["trailing space ", "trailing-space"],
];

for (const [name, slug] of cases) {
  test(`slugify ${JSON.stringify(name)} gives ${slug}`, () => {
    assert.equal(slugify(name), slug);
  });
}

const slugRows = [
  ["con", false],
  ["nul", false],
  ["com1", false],
  ["lpt9", false],
  ["console", true],
  ["com10", true],
  ["con-note", true],
];

for (const [slug, accepted] of slugRows) {
  test(`assertSlug ${accepted ? "accepts" : "rejects"} ${slug}`, () => {
    if (accepted) assert.doesNotThrow(() => assertSlug(slug));
    else assert.throws(() => assertSlug(slug), /invalid slug/);
  });
}
