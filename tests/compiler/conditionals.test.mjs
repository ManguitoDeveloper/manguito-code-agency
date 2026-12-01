import { test } from "node:test";
import assert from "node:assert/strict";
import { applyConditionals } from "../../payload/core/lib/compiler/conditionals.mjs";

const kit = { a: { on: true, off: false }, top: true };

const outputCases = [
  [
    "true keeps content and strips markers",
    "- x\n<!-- if a.on -->\n- y\n<!-- /if -->\n- z\n",
    "- x\n- y\n- z",
  ],
  [
    "false drops the block",
    "- x\n<!-- if a.off -->\n- y\n<!-- /if -->\n- z\n",
    "- x\n- z",
  ],
  [
    "missing key drops the block",
    "- x\n<!-- if a.missing -->\n- y\n<!-- /if -->\n- z\n",
    "- x\n- z",
  ],
  [
    "non-boolean value drops the block",
    "<!-- if a -->\nhidden\n<!-- /if -->\nshown\n",
    "shown",
  ],
  [
    "blank lines inside a kept block are trimmed",
    "## H\n\n<!-- if top -->\n\n- y\n\n<!-- /if -->\n",
    "## H\n\n- y",
  ],
  [
    "list items split by pairs stay tight",
    "- a\n\n<!-- if top -->\n\n- b\n\n<!-- /if -->\n\n- c\n",
    "- a\n- b\n- c",
  ],
  [
    "dropped block between paragraphs leaves one blank line",
    "one\n\n<!-- if a.off -->\n\ntwo\n\n<!-- /if -->\n\nthree\n",
    "one\n\nthree",
  ],
  [
    "blank runs outside pairs are kept",
    "one\n\n\ntwo\n<!-- if top -->\nx\n<!-- /if -->\n",
    "one\n\n\ntwo\nx",
  ],
];

for (const [name, input, expected] of outputCases) {
  test(`conditionals: ${name}`, () => {
    assert.equal(applyConditionals(input, kit, "t"), expected);
  });
}

const errorCases = [
  [
    "nested pairs",
    "<!-- if top -->\n<!-- if top -->\nx\n<!-- /if -->\n<!-- /if -->\n",
    /do not nest/,
  ],
  ["closer without opener", "x\n<!-- /if -->\n", /without an opener/],
  ["unclosed opener", "<!-- if top -->\nx\n", /without <!-- \/if -->/],
  ["malformed opener", "<!-- if -->\nx\n<!-- /if -->\n", /malformed/],
];

for (const [name, input, pattern] of errorCases) {
  test(`conditionals: rejects ${name}`, () => {
    assert.throws(() => applyConditionals(input, kit, "t"), pattern);
  });
}
