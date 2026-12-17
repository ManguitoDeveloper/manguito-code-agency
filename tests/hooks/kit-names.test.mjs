import { test } from "node:test";
import assert from "node:assert/strict";
import { namesKitItem } from "../../payload/core/lib/hooks/kit-names.mjs";

const NAMES = [
  [".agents", true],
  [".agents/kit.json", true],
  ["./.agents", true],
  ["../.agents/core", true],
  ["../../.claude/settings.json", true],
  ["kit.json", true],
  ["sub/kit.json", false],
  ["sub/../kit.json", true],
  ["a/../.agents", true],
  ["../../kit.json", true],
  ["hooks.json", true],
  [".agents/hooks.json", true],
  ["core", true],
  ["core/lib/hooks", true],
  ["./core/x", true],
  ["a/.agents/x", true],
  ["a/.claude", true],
  [".AGENTS", process.platform !== "linux"],
  ["src/core", false],
  ["src/core/x.js", false],
  ["notes.txt", false],
  ["node_modules", false],
  ["dist/hooks.txt", false],
  ["", false],
  [".", false],
  ["..", false],
  ["/abs/.agents", false],
  ["C:/ws/.agents", false],
  [".ag*", true],
  [".a?ents", true],
  [".[a]gents", true],
  [".[!x]gents", true],
  [".[a-b]gents", true],
  [".ag*/x", true],
  ["*", true],
  ["c*", true],
  ["co?e", true],
  ["*.json", true],
  ["sub/*.json", false],
  ["*/kit.json", true],
  ["*/.agents", true],
  ["*.log", false],
  ["x*", false],
  ["?", false],
  ["[xyz]", false],
  ["src/*", false],
  ["a/*/b", false],
  ["{.agents,x}", true],
  [".agent{s,}", true],
  ["x/{a,.claude}", true],
  ["{a,{b,.agents}}", true],
  ["kit.{json,x}", true],
  ["{a,b", true],
  ["{a,b}", false],
  ["a{b,c}d", false],
  ["{src,dist}/x", false],
  ["[", false],
  ["[a", false],
];

for (const [path, expected] of NAMES) {
  test(`namesKitItem(${JSON.stringify(path)}) is ${expected}`, () => {
    assert.equal(namesKitItem(path), expected);
  });
}

test("a very long pattern is treated as a match", () => {
  assert.equal(namesKitItem(`${"*".repeat(2000)}x`), true);
});
