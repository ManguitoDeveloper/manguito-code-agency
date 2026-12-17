import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyBlock,
  extractBlock,
  locateBlock,
  restoreMarkdown,
  stripBlock,
} from "../../src/installer/md-block.mjs";
import {
  deletePath,
  getPath,
  mergeOwned,
  parseJsonObject,
  releaseOwned,
  setPath,
} from "../../src/installer/json-merge.mjs";
import { posix, resolve, win32 } from "node:path";
import {
  createManifest,
  relativeEngineHome,
  workspaceEngineHome,
} from "../../src/installer/manifest.mjs";
import { backupStamp } from "../../src/installer/backup.mjs";

const block = "<!-- mca:begin -->\nbody\n<!-- mca:end -->";

const roundTrips = [
  ["empty file", ""],
  ["text with a trailing newline", "# Title\n\ntext\n"],
  ["text without a trailing newline", "# Title\n\ntext"],
  ["several trailing newlines", "text\n\n\n"],
  ["only a newline", "\n"],
];

for (const [label, original] of roundTrips) {
  test(`markdown block round trip: ${label}`, () => {
    const merged = applyBlock(original, block);
    assert.equal(extractBlock(merged), block);
    assert.equal(
      restoreMarkdown({ current: merged, backup: original }),
      original,
    );
  });
}

test("stripBlock removes an in-place block and keeps both sides", () => {
  const text = `top\n\n${block}\n\nbottom\n`;
  assert.equal(stripBlock(text), "top\n\n\nbottom\n");
  assert.equal(stripBlock("nothing"), "nothing");
});

test("restoreMarkdown falls back to stripping when the outside text changed", () => {
  const merged = applyBlock("old\n", block);
  const edited = merged.replace("old", "edited");
  assert.equal(
    restoreMarkdown({ current: edited, backup: "old\n" }),
    "edited\n",
  );
});

const unbalanced = [
  ["begin only", "<!-- mca:begin -->\nx\n"],
  ["end only", "x\n<!-- mca:end -->\n"],
  ["reversed", "<!-- mca:end -->\n<!-- mca:begin -->\n"],
  ["duplicated", `${block}\n${block}\n`],
];

for (const [label, text] of unbalanced) {
  test(`markdown markers refused: ${label}`, () => {
    assert.throws(
      () => locateBlock(text),
      (error) => error.code === "MD_UNBALANCED",
    );
  });
}

const OLD_BEGIN = "<!-- agency:begin -->";
const OLD_END = "<!-- agency:end -->";
const oldBlock = `${OLD_BEGIN}\nold body\n${OLD_END}`;

const legacyRewrites = [
  ["alone", oldBlock, block.replace("body", "new")],
  [
    "between user text",
    `top\n\n${oldBlock}\n\nbottom\n`,
    `top\n\n${block.replace("body", "new")}\n\nbottom\n`,
  ],
  [
    "with CRLF endings",
    `top\r\n${OLD_BEGIN}\r\nold\r\n${OLD_END}\r\nbottom\r\n`,
    `top\r\n<!-- mca:begin -->\r\nnew\r\n<!-- mca:end -->\r\nbottom\r\n`,
  ],
];

for (const [label, text, expected] of legacyRewrites) {
  test(`an agency block is rewritten in place to mca markers: ${label}`, () => {
    const next = block
      .replace("body", "new")
      .replaceAll("\n", text.includes("\r\n") ? "\r\n" : "\n");
    assert.equal(applyBlock(text, next), expected);
  });
}

const legacyRefused = [
  ["agency begin only", `${OLD_BEGIN}\nx\n`],
  ["agency end before begin", `${OLD_END}\n${OLD_BEGIN}\n`],
  ["agency block twice", `${oldBlock}\n${oldBlock}\n`],
  ["agency and mca blocks together", `${oldBlock}\n${block}\n`],
  ["agency begin with mca end", `${OLD_BEGIN}\nx\n<!-- mca:end -->\n`],
];

for (const [label, text] of legacyRefused) {
  test(`mixed or broken markers are refused, never guessed: ${label}`, () => {
    assert.throws(
      () => applyBlock(text, block),
      (error) => error.code === "MD_UNBALANCED",
    );
    assert.throws(
      () => locateBlock(text),
      (error) => error.code === "MD_UNBALANCED",
    );
  });
}

test("json paths: get, set with parents, delete prunes empty parents", () => {
  const value = {};
  setPath(value, "a.b.c", 1);
  assert.deepEqual(value, { a: { b: { c: 1 } } });
  assert.deepEqual(getPath(value, "a.b"), { found: true, value: { c: 1 } });
  assert.deepEqual(getPath(value, "a.x"), { found: false });
  deletePath(value, "a.b.c");
  assert.deepEqual(value, {});
});

test("mergeOwned records prior values, keeps order, and release restores", () => {
  const current = { z: 1, a: { keep: true }, own: "mine" };
  const desired = [
    ["own", "kit"],
    ["a.added", 2],
    ["fresh", true],
  ];
  const merged = mergeOwned(current, desired);
  assert.deepEqual(Object.keys(merged.value), ["z", "a", "own", "fresh"]);
  assert.deepEqual(merged.keys, ["own", "a.added", "fresh"]);
  assert.deepEqual(merged.prior, { own: "mine" });
  const again = mergeOwned(merged.value, desired, merged);
  assert.deepEqual(again.value, merged.value);
  assert.deepEqual(again.prior, merged.prior);
  const restored = releaseOwned(merged.value, merged, () => true);
  assert.deepEqual(restored.value, current);
  assert.deepEqual(restored.manual, []);
});

test("mergeOwned never restores prior values unless the policy allows it", () => {
  const first = mergeOwned({ x: 1 }, [["x", 2]]);
  const dropped = mergeOwned(first.value, [], first);
  assert.deepEqual(dropped.value, {});
  assert.deepEqual(dropped.manual, [["x", 1]]);
  const released = releaseOwned(first.value, first, () => false);
  assert.deepEqual(released, { value: {}, manual: [["x", 1]] });
});

test("mergeOwned releases keys the kit no longer owns", () => {
  const first = mergeOwned({ x: 1 }, [
    ["x", 2],
    ["y", 3],
  ]);
  const second = mergeOwned(first.value, [["x", 2]], first);
  assert.deepEqual(second.value, { x: 2 });
  assert.deepEqual(second.keys, ["x"]);
});

const parses = [
  ["object", '{"a":1}', true],
  ["blank is an empty object", "  \n", true],
  ["comments", '{\n// c\n"a":1}', false],
  ["trailing comma", '{"a":1,}', false],
  ["array", "[1]", false],
];

for (const [label, text, ok] of parses) {
  test(`parseJsonObject: ${label}`, () => {
    assert.equal(parseJsonObject(text).ok, ok);
  });
}

test("manifest serializes sorted and stable, normalizing missing fields to null", () => {
  const manifest = createManifest();
  manifest.setEngineVersion("1.0.0");
  manifest.upsert({ path: "b", mode: "linked", target: "../x" });
  manifest.upsert({ path: "a", mode: "created", sha256: "ff" });
  const text = manifest.serialize((body) => body);
  const parsed = JSON.parse(text);
  assert.deepEqual(
    parsed.entries.map((e) => e.path),
    ["a", "b"],
  );
  assert.deepEqual(parsed.entries[1], {
    path: "b",
    mode: "linked",
    sha256: null,
    target: "../x",
    keys: null,
    prior: null,
    backup: null,
  });
  assert.equal(
    createManifest(parsed).serialize((body) => body),
    text,
  );
});

test("backup stamps are compact UTC timestamps", () => {
  assert.equal(
    backupStamp(new Date("2026-12-01T10:15:30.123Z")),
    "20261201T101530Z",
  );
});

const engineHomeRows = [
  ["posix sibling", posix, "/w/ws", "/w/engine", "../engine"],
  ["win32 sibling", win32, "C:\\w\\ws", "C:\\w\\engine", "../engine"],
  ["win32 nested", win32, "C:\\w\\ws", "C:\\w\\ws\\e\\x", "e/x"],
  ["win32 other drive", win32, "C:\\w\\ws", "D:\\engine", "D:/engine"],
];

for (const [name, pathModule, workspace, engine, expected] of engineHomeRows) {
  test(`MCA-107: engine.home is written with forward slashes (${name})`, () => {
    assert.equal(relativeEngineHome(workspace, engine, pathModule), expected);
  });
}

for (const home of ["../engine", "..\\engine"]) {
  test(`MCA-107: engine.home reads either separator (${home})`, () => {
    const found = workspaceEngineHome(resolve("/w/ws"), { engine: { home } });
    assert.equal(found, resolve("/w/engine"));
  });
}
