import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createTerminal } from "../../src/output/terminal.mjs";
import { makeStream, ESC } from "../helpers/fake-terminal.mjs";

const build = ({ stream = {}, env = {}, platform = "darwin" } = {}) =>
  createTerminal({ stream: makeStream(stream), env, platform });

describe("detection", () => {
  const rows = [
    [{ isTTY: false }, {}, "darwin", { tty: false, color: false }],
    [{}, {}, "darwin", { tty: true, color: true }],
    [{}, { TERM: "dumb" }, "darwin", { tty: false, color: false }],
    [{}, { NO_COLOR: "1" }, "darwin", { tty: true, color: false }],
    [{}, { NO_COLOR: "" }, "darwin", { tty: true, color: true }],
    [{}, { FORCE_COLOR: "0" }, "darwin", { tty: true, color: false }],
    [{ depth: 1 }, {}, "darwin", { tty: true, color: false }],
    [
      { isTTY: false },
      { FORCE_COLOR: "1" },
      "linux",
      { tty: false, color: false },
    ],
  ];
  for (const [stream, env, platform, want] of rows) {
    test(`${JSON.stringify(stream)} ${JSON.stringify(env)} ${platform}`, () => {
      const term = build({ stream, env, platform });
      assert.equal(term.tty, want.tty);
      assert.equal(term.color, want.color);
    });
  }

  test("depth follows the stream only when colour is on", () => {
    assert.equal(build({ stream: { depth: 8 } }).depth, 8);
    assert.equal(build({ env: { NO_COLOR: "1" } }).depth, 1);
  });

  const unicodeRows = [
    ["darwin", {}, true],
    ["linux", {}, true],
    ["win32", {}, false],
    ["win32", { WT_SESSION: "x" }, true],
    ["win32", { TERM_PROGRAM: "vscode" }, true],
    ["win32", { ConEmuANSI: "ON" }, true],
    ["win32", { ConEmuANSI: "OFF" }, false],
  ];
  for (const [platform, env, want] of unicodeRows) {
    test(`unicode ${platform} ${JSON.stringify(env)}`, () => {
      assert.equal(build({ platform, env }).unicode, want);
    });
  }

  test("columns defaults to 80", () => {
    assert.equal(build({ stream: { columns: undefined } }).columns, 80);
    assert.equal(build({ stream: { columns: 120 } }).columns, 120);
  });
});

describe("printable", () => {
  const rows = [
    ["plain", "plain"],
    ["a\tb", "a\tb"],
    [`x${ESC}[2Ky`, "xy"],
    ["a\rb", "ab"],
    [`${ESC}]8;;https://example.test${ESC}\\link${ESC}]8;;${ESC}\\`, "link"],
    ["a\u009b2Kb", "a2Kb"],
    ["a\u0007b\u0000c\u007fd", "abcd"],
    [`a${ESC}b`, "ab"],
    [`${ESC}[31mred${ESC}[0m`, "red"],
    ["a\nb", "ab"],
    ["a\u202eb\u202ac\u202cd", "abcd"],
    ["a\u2066b\u2069c\u200ed\u200fe\u061cf", "abcdef"],
  ];
  for (const [input, want] of rows) {
    test(JSON.stringify(input), () => {
      assert.equal(build().printable(input), want);
    });
  }

  test("non-strings are stringified", () => {
    assert.equal(build().printable(42), "42");
    assert.equal(build().printable(undefined), "");
  });
});

describe("styling", () => {
  const rows = [
    ["bold", "\u001b[1mx\u001b[0m"],
    ["dim", "\u001b[2mx\u001b[0m"],
    ["green", "\u001b[32mx\u001b[0m"],
    ["red", "\u001b[31mx\u001b[0m"],
    ["cyan", "\u001b[36mx\u001b[0m"],
  ];
  for (const [name, want] of rows) {
    test(name, () => {
      assert.equal(build()[name]("x"), want);
      assert.equal(build({ env: { NO_COLOR: "1" } })[name]("x"), "x");
    });
  }

  const paintRows = [
    [24, "#ea7b29", "\u001b[38;2;234;123;41m#\u001b[0m"],
    [8, "#ea7b29", "\u001b[38;5;209m#\u001b[0m"],
    [4, "#ea7b29", "\u001b[31m#\u001b[0m"],
    [4, "#fcd852", "\u001b[33m#\u001b[0m"],
    [4, "#5da92f", "\u001b[32m#\u001b[0m"],
    [4, "#9bd46a", "\u001b[32m#\u001b[0m"],
    [1, "#ea7b29", "#"],
  ];
  for (const [depth, hex, want] of paintRows) {
    test(`paint ${hex} at depth ${depth}`, () => {
      assert.equal(build({ stream: { depth } }).paint(hex, "#"), want);
    });
  }

  test("paint leaves an empty colour alone", () => {
    assert.equal(build().paint("", " "), " ");
    assert.equal(build({ env: { NO_COLOR: "1" } }).paint("#ea7b29", "#"), "#");
  });
});
