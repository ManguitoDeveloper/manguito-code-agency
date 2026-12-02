import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenize } from "../../payload/core/lib/hooks/shell.mjs";

const rows = [
  [
    "a drive path",
    "rm -rf C:\\Users\\me\\ws",
    "win32",
    ["rm", "-rf", "C:\\Users\\me\\ws"],
  ],
  [
    "a drive path on linux",
    "rm -rf C:\\Users\\me",
    "linux",
    ["rm", "-rf", "C:Usersme"],
  ],
  ["an escaped space on win32", "rm a\\ b", "win32", ["rm", "a b"]],
  ["an escaped quote on win32", 'echo \\"x', "win32", ["echo", '"x']],
  [
    "a quoted drive path",
    'rm -rf "C:\\Users\\me"',
    "win32",
    ["rm", "-rf", "C:\\Users\\me"],
  ],
  [
    "a quoted drive path on darwin",
    'rm -rf "C:\\Users\\me"',
    "darwin",
    ["rm", "-rf", "C:\\Users\\me"],
  ],
];

for (const [name, segment, platform, expected] of rows) {
  test(`tokenize: ${name}`, () => {
    assert.deepEqual(tokenize(segment, platform), expected);
  });
}
