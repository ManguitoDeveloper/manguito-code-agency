import { test } from "node:test";
import assert from "node:assert/strict";
import { createShellChecker } from "../../payload/core/lib/hooks/guard-shell.mjs";
import { tokenizeReadings } from "../../payload/core/lib/hooks/shell.mjs";
import { slashPath } from "../helpers/platform.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

const ws = makeTempDir("mca-backslash-");
const ctx = {
  config: {},
  workspace: ws,
  homedir: ws,
  repoDirs: () => [],
};
const readOnly = (abs) =>
  slashPath(abs).endsWith("/.agents/kit.json") ? "read-only" : null;
const checker = (platform) =>
  createShellChecker(ctx, readOnly, () => null, { platform });

const readings = [
  ["no backslash", "rm -rf a", "win32", [["rm", "-rf", "a"]]],
  [
    "a backslash before a plain letter on win32",
    "echo x > .agents/ki\\t.json",
    "win32",
    [
      ["echo", "x", ">", ".agents/ki\\t.json"],
      ["echo", "x", ">", ".agents/kit.json"],
    ],
  ],
  [
    "a drive path on win32",
    "rm -rf C:\\Users\\dev\\ws",
    "win32",
    [
      ["rm", "-rf", "C:\\Users\\dev\\ws"],
      ["rm", "-rf", "C:Usersdevws"],
    ],
  ],
  ["an escaped space on win32", "rm a\\ b", "win32", [["rm", "a b"]]],
  [
    "a backslash on linux",
    "echo x > ki\\t.json",
    "linux",
    [["echo", "x", ">", "kit.json"]],
  ],
];

for (const [name, segment, platform, expected] of readings) {
  test(`tokenizer readings: ${name}`, () => {
    assert.deepEqual(tokenizeReadings(segment, platform), expected);
  });
}

const commands = [
  [
    "a write through a dropped backslash",
    "echo x > .agents/ki\\t.json",
    "block",
  ],
  ["a plain write", "echo x > .agents/kit.json", "block"],
  ["a write elsewhere", "echo x > notes/ki\\t.json", "pass"],
  [
    "a cd that differs by reading",
    "cd .ag\\ents && echo x > kit.json",
    "block",
  ],
  [
    "a cd in a subshell that differs by reading",
    "(cd .ag\\ents) && echo x > kit.json",
    "pass",
  ],
  ["a literal backslash name", "echo x > ki\\t.json", "pass"],
];

for (const [name, command, expected] of commands) {
  test(`win32 reads both ways: ${name}`, () => {
    const verdict = checker("win32")(command, ws);
    assert.equal(verdict?.action ?? "pass", expected);
  });
}
