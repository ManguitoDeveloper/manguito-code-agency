import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { checkRenamed } from "../../payload/core/lib/doctor/renamed.mjs";
import { posixOnly } from "../helpers/platform.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const OLD_COMMAND = "Run /agency-ship first.\n";
const OLD_MARKER = "<!-- agency:begin -->\n";

function workspace() {
  const ws = makeTempDir("mca-renamed-");
  roots.push(ws);
  const put = (rel, text) => {
    mkdirSync(dirname(join(ws, rel)), { recursive: true });
    writeFileSync(join(ws, rel), text);
  };
  const link = (rel, text) => {
    put("outside.txt", text);
    mkdirSync(dirname(join(ws, rel)), { recursive: true });
    symlinkSync(join(ws, "outside.txt"), join(ws, rel));
  };
  const fifo = (rel) => {
    mkdirSync(dirname(join(ws, rel)), { recursive: true });
    spawnSync("mkfifo", [join(ws, rel)]);
  };
  return { ws, put, link, fifo };
}

function verdict(ws) {
  let found;
  checkRenamed(
    (_id, status, message) => {
      found = { status, message };
    },
    { ws, lock: { entries: [] } },
  );
  return found;
}

const overlay = ".agents/overlay/rules";
const big = `${"x".repeat(2 * 1024 * 1024)}\n`;

const ignored = [
  [
    "an oversized overlay",
    (w) => w.put(`${overlay}/big.md`, big + OLD_COMMAND),
  ],
  ["a linked overlay", (w) => w.link(`${overlay}/link.md`, OLD_COMMAND)],
  ["a fifo overlay", (w) => w.fifo(`${overlay}/fifo.md`)],
  ["a linked AGENTS.md", (w) => w.link("AGENTS.md", OLD_MARKER)],
  ["a fifo CLAUDE.md", (w) => w.fifo("CLAUDE.md")],
  ["an oversized AGENTS.md", (w) => w.put("AGENTS.md", big + OLD_MARKER)],
  [
    "a linked settings.json",
    (w) => w.link(".claude/settings.json", "core/bin/agency.mjs"),
  ],
  ["a fifo settings.json", (w) => w.fifo(".claude/settings.json")],
  ["a fifo hooks.json", (w) => w.fifo(".agents/hooks.json")],
];

const flagged = [
  ["a plain overlay", (w) => w.put(`${overlay}/plain.md`, OLD_COMMAND)],
  ["a plain AGENTS.md", (w) => w.put("AGENTS.md", OLD_MARKER)],
  [
    "a plain settings.json",
    (w) => w.put(".claude/settings.json", '{"x":"core/bin/agency.mjs"}'),
  ],
];

describe("the renamed check", posixOnly("needs mkfifo and links"), () => {
  for (const [name, plant] of ignored) {
    test(`reads nothing from ${name}`, () => {
      const w = workspace();
      plant(w);
      assert.equal(verdict(w.ws).status, "ok");
    });
  }

  for (const [name, plant] of flagged) {
    test(`still reads ${name}`, () => {
      const w = workspace();
      plant(w);
      assert.equal(verdict(w.ws).status, "warn");
    });
  }
});
