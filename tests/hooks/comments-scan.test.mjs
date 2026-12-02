import { test } from "node:test";
import assert from "node:assert/strict";
import {
  scanText,
  styleOf,
} from "../../payload/core/lib/hooks/comments-scan.mjs";
import { compileGlob, matchesAny } from "../../payload/core/lib/hooks/glob.mjs";

const SL = "/".repeat(2);
const BO = "/" + "*";
const BC = "*" + "/";

function kinds(file, lines, options = {}, added = null) {
  return scanText(
    lines.join("\n"),
    { style: styleOf(file), ...options },
    added,
  ).map((item) => item.kind);
}

const table = [
  ["line comment", "a.mjs", [`const a = 1;`, `${SL} narrate`], ["comment"]],
  ["trailing comment", "a.ts", [`const a = 1; ${SL} narrate`], ["comment"]],
  ["url inside a string", "a.js", [`const u = "http:${SL}example.test";`], []],
  [
    "comment marker inside a template",
    "a.js",
    ["const t = `${SL} not a comment`;"],
    [],
  ],
  [
    "block comment lines",
    "a.ts",
    [`${BO}`, " note one", " note two", `${BC}`],
    ["comment", "comment"],
  ],
  [
    "inline block comment",
    "a.ts",
    [`const a = ${BO} why ${BC} 1;`],
    ["comment"],
  ],
  [
    "doc block",
    "a.ts",
    [`${BO}*`, " * explains the function", ` ${BC}`],
    ["comment"],
  ],
  ["lint pragma", "a.mjs", [`${SL} eslint-disable-next-line no-console`], []],
  ["todo with owner", "a.mjs", [`${SL} TODO(owner): remove`], []],
  ["bare todo", "a.mjs", [`${SL} TODO remove`], ["comment"]],
  ["as any", "a.ts", ["const a = b as any;"], ["cast"]],
  ["as unknown", "a.tsx", ["const a = b as unknown as T;"], ["cast"]],
  ["ts directive", "a.ts", [`${SL} @ts-ignore`], ["cast"]],
  ["as any in a string", "a.ts", ['const s = "x as any";'], []],
  ["python comment", "a.py", ["x = 1", "# narrate"], ["comment"]],
  ["python trailing", "a.py", ["x = 1  # narrate"], ["comment"]],
  ["python shebang", "a.py", ["#!/usr/bin/env python3"], []],
  ["python pragma", "a.py", ["import x  # type: ignore"], []],
  ["python hash in string", "a.py", ['x = "a # b"'], []],
  ["shell comment", "a.sh", ["echo hi", "# narrate"], ["comment"]],
  ["shell arg count", "a.sh", ["echo $# ${#names}"], []],
  ["shell lint pragma", "a.sh", ["# shellcheck disable=SC2086"], []],
  ["sql comment", "a.sql", ["select 1; -- narrate"], ["comment"]],
  ["sql dashes in string", "a.sql", ["select '--x';"], []],
  ["plain code", "a.mjs", ["export const a = 1;"], []],
];

for (const [name, file, lines, expected] of table) {
  test(`scan: ${name}`, () => {
    assert.deepEqual(kinds(file, lines), expected);
  });
}

test("scan: tag-only jsdoc is allowed only with the jsdoc option", () => {
  const lines = [
    `${BO}*`,
    " * @param {string} name",
    " * @returns {number}",
    ` ${BC}`,
  ];
  assert.deepEqual(kinds("a.mjs", lines, { jsdoc: "tags" }), []);
  assert.deepEqual(kinds("a.mjs", lines), ["comment", "comment"]);
  const prose = [
    `${BO}*`,
    " * Adds numbers.",
    " * @param {number} a",
    ` ${BC}`,
  ];
  assert.deepEqual(kinds("a.mjs", prose, { jsdoc: "tags" }), [
    "comment",
    "comment",
  ]);
});

test("scan: only added lines are reported", () => {
  const lines = [`${SL} old`, "const a = 1;", `${SL} new`];
  const found = scanText(lines.join("\n"), { style: "c" }, new Set([3]));
  assert.deepEqual(
    found.map((item) => item.line),
    [3],
  );
});

test("scan: a long hostile line stays fast", () => {
  const started = Date.now();
  kinds("a.mjs", [`${"a / ".repeat(100_000)}`, `${"'".repeat(100_000)}`]);
  assert.ok(Date.now() - started < 2000);
});

test("styleOf maps extensions and ignores unknown ones", () => {
  assert.equal(styleOf("x.tsx"), "c");
  assert.equal(styleOf("x.py"), "hash");
  assert.equal(styleOf("x.sql"), "sql");
  assert.equal(styleOf("x.md"), null);
});

const globs = [
  ["*/src/**", "alpha/src/a/b.ts", true],
  ["*/src/**", "src/a.ts", false],
  ["*/src/**", "alpha/lib/a.ts", false],
  ["**/node_modules/**", "alpha/node_modules/x/y.js", true],
  ["**/node_modules/**", "node_modules/x.js", true],
  ["**/*.test.mjs", "a/b/c.test.mjs", true],
  ["**/*.test.mjs", "c.test.mjs", true],
  ["alpha/{src,lib}/*.ts", "alpha/lib/a.ts", true],
  ["alpha/{src,lib}/*.ts", "alpha/lib/x/a.ts", false],
  [".agents/skills/agency-*/**", ".agents/skills/agency-test/SKILL.md", true],
  [".agents/skills/agency-*/**", ".agents/skills/mine/SKILL.md", false],
  ["a.b", "axb", false],
  ["file?.txt", "file1.txt", true],
  ["a/{b,{c,d}}/x", "a/d/x", true],
  ["a/{b,c", "a/c", true],
  ["a}b,c", "a}b,c", true],
  ["**/**/x", "p/q/x", true],
  ["a**b", "a/x/b", true],
];

for (const [glob, path, expected] of globs) {
  test(`glob ${glob} vs ${path}`, () => {
    assert.equal(compileGlob(glob).test(path), expected);
  });
}

test("matchesAny tolerates a missing list", () => {
  assert.equal(matchesAny(undefined, "a"), false);
  assert.equal(matchesAny(["a"], "a"), true);
});

test("a hostile glob is matched in linear time", () => {
  const path = "a".repeat(3000);
  const started = Date.now();
  assert.equal(compileGlob("**a**a**a**a**a**a**b").test(path), false);
  assert.equal(compileGlob("**a**a**a**a**a**a**a").test(path), true);
  assert.ok(Date.now() - started < 1000);
});
