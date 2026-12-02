import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyBlock,
  extractBlock,
  locateBlock,
} from "../../payload/core/lib/compiler/managed-block.mjs";
import { restoreMarkdown, stripBlock } from "../../src/installer/md-block.mjs";

const block = "<!-- agency:begin -->\nbody\n<!-- agency:end -->";

const endings = [
  ["LF", "\n"],
  ["CRLF", "\r\n"],
];

function inEnding(text, eol) {
  return text.replaceAll("\n", eol);
}

function bareLineFeeds(text) {
  return text.replaceAll("\r\n", "").includes("\n");
}

for (const [label, eol] of endings) {
  const original = inEnding("# Title\n\ntext\n", eol);

  test(`${label}: a block appended to a user file keeps the file's line endings`, () => {
    const merged = applyBlock(original, block);
    assert.equal(merged, `${original}${eol}${inEnding(block, eol)}${eol}`);
    if (eol === "\r\n") assert.equal(bareLineFeeds(merged), false);
  });

  test(`${label}: the markers are located without a carriage return`, () => {
    const merged = applyBlock(original, block);
    const found = locateBlock(merged);
    assert.equal(merged.slice(found.start, found.end), inEnding(block, eol));
    assert.equal(extractBlock(merged).endsWith("\r"), false);
  });

  test(`${label}: replacing the block in place keeps the text around it`, () => {
    const merged = applyBlock(original, block);
    const updated = applyBlock(merged, block.replace("body", "new body"));
    assert.equal(updated, merged.replace("body", "new body"));
    assert.ok(updated.endsWith(`${eol}`));
  });

  test(`${label}: strip and restore give the original back`, () => {
    const merged = applyBlock(original, block);
    assert.equal(stripBlock(merged), original);
    assert.equal(
      restoreMarkdown({ current: merged, backup: original }),
      original,
    );
  });
}

const trailingRows = [
  ["LF with spaces", "\n", "  "],
  ["LF with a tab", "\n", "\t"],
  ["CRLF with spaces", "\r\n", "   "],
];

for (const [label, eol, trailing] of trailingRows) {
  test(`strip leaves no stray line after an end marker followed by ${label}`, () => {
    const original = inEnding("# Title\n\ntext\n", eol);
    const spaced = applyBlock(original, block).replace(
      "agency:end -->",
      `agency:end -->${trailing}`,
    );
    assert.equal(stripBlock(spaced), original);
  });
}
