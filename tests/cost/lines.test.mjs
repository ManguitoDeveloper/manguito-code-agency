import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { forEachLine } from "../../payload/core/lib/hooks/regular-file.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

let dir;
beforeEach(() => {
  dir = makeTempDir("mca-lines-");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function read(text, options) {
  const path = join(dir, "t.jsonl");
  writeFileSync(path, text);
  const lines = [];
  const result = forEachLine(path, (line) => lines.push(line), options);
  return { lines, result };
}

describe("forEachLine", () => {
  const chunkSizes = [1, 3, 7, 1024 * 1024];
  for (const chunkBytes of chunkSizes) {
    test(`lines come out whole with ${chunkBytes}-byte chunks`, () => {
      const { lines, result } = read("one\ntwo\n\nthree", { chunkBytes });
      assert.deepEqual(lines, ["one", "two", "", "three"]);
      assert.equal(result.ok, true);
      assert.equal(result.partial, null);
    });

    test(`needles keep only matching lines with ${chunkBytes}-byte chunks`, () => {
      const { lines } = read('a "usage" 1\nb\nc "usage" 2\n', {
        chunkBytes,
        needles: ['"usage"'],
      });
      assert.deepEqual(lines, ['a "usage" 1', 'c "usage" 2']);
    });

    test(`an oversized line is skipped once with ${chunkBytes}-byte chunks`, () => {
      const { lines, result } = read(
        `ok\n${"x".repeat(50)}\nafter\n${"y".repeat(60)}`,
        {
          chunkBytes,
          maxLineBytes: 20,
        },
      );
      assert.deepEqual(lines, ["ok", "after"]);
      assert.equal(result.skippedLines, 2);
    });
  }

  test("multi-byte characters split across chunks survive", () => {
    const { lines } = read("héllo wörld ✓\n", { chunkBytes: 2 });
    assert.deepEqual(lines, ["héllo wörld ✓"]);
  });

  test("a file cap smaller than the file reports partial", () => {
    const { lines, result } = read("aaaa\nbbbb\ncccc\n", { maxFileBytes: 7 });
    assert.deepEqual(lines, ["aaaa"]);
    assert.equal(result.partial, "file-size");
  });

  test("a file exactly at the cap is not partial", () => {
    const { result } = read("aaaa\n", { maxFileBytes: 5 });
    assert.equal(result.partial, null);
  });

  test("a missing file is not ok", () => {
    const result = forEachLine(join(dir, "nope"), () => {});
    assert.equal(result.ok, false);
  });

  test("a directory is not ok", () => {
    assert.equal(forEachLine(dir, () => {}).ok, false);
  });
});
