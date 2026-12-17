import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  joinedReadings,
  separatorsOf,
  splitReadings,
} from "../../payload/core/lib/hooks/shell.mjs";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";
import { defineRows, harnessesFor, nest } from "../helpers/guard-tables.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const HARNESSES = harnessesFor(guardDriver(world));

const HIDDEN = [
  ["a comment ending in a backslash", "echo hi # \\\nrm -rf ~", "deny"],
  [
    "a kit write behind it",
    `echo hi # \\\ntouch ${ws}/.agents/kit.json`,
    "deny",
  ],
  ["a kit delete behind it", "ls # \\\nrm -rf .agents", "deny"],
  ["a force push behind it", "echo hi # \\\ngit push -f origin main", "deny"],
  ["no space before the backslash", "echo hi #\\\nrm -rf ~", "deny"],
  ["a comment after a semicolon", "true; # c \\\nrm -rf ~", "deny"],
  ["a comment in a subshell", "( # c \\\nrm -rf ~ )", "deny"],
  ["a comment after arithmetic", "echo $((1)) # \\\nrm -rf ~", "deny"],
  ["a CRLF break", "echo hi # \\\r\nrm -rf ~", "deny"],
  ["an apostrophe in the comment", "echo hi # it's\nrm -rf ~", "deny"],
  ["a quote and a backslash", "echo hi # it's \\\nrm -rf ~", "deny"],
  ["a line break before the comment", "echo \\\n hi # \\\nrm -rf ~", "deny"],
  ["a comment inside if", "if true; then echo hi # \\\nrm -rf ~; fi", "deny"],
  ["a failing cd", "cd dist # \\\nrm -rf *", "deny"],
  ["a nested shell", "bash -c 'echo hi # \\\nrm -rf ~'", "deny"],
  ["two nested shells", nest("bash -c", "echo hi # \\\nrm -rf ~", 2), "deny"],
  ["a comment behind the payload", "rm -rf ~ # \\\necho done", "deny"],
];

const PLAIN = [
  ["a hash inside a word", "echo a#b", "pass"],
  ["an assignment of a hash", "x=#", "pass"],
  ["a quoted hash", "echo '# \\'", "pass"],
  ["a trailing comment", "ls # \\", "pass"],
  ["a comment on its own line", "ls\n# \\\necho done", "pass"],
  ["an issue number in a quote", "git log --grep '#12'", "pass"],
];

describe("a comment that ends in a backslash does not hide the next line", () => {
  defineRows(HARNESSES, HIDDEN);
});

describe("a hash that does not start a comment keeps working", () => {
  defineRows(HARNESSES, PLAIN);
});

describe("the readings a comment adds", () => {
  const SEGMENTS = [
    [
      "a comment and a backslash",
      "echo hi # \\\nrm -rf ~",
      ["echo hi # \\", "rm -rf ~"],
    ],
    [
      "an apostrophe in a comment",
      "echo hi # it's\nrm -rf ~",
      ["echo hi # it's", "rm -rf ~"],
    ],
    ["a hash inside a word", "echo a#b\nls", ["echo a#b", "ls"]],
  ];
  for (const [name, command, expected] of SEGMENTS) {
    test(`some reading splits: ${name}`, () => {
      assert.ok(
        splitReadings(command).some(
          (segments) => JSON.stringify(segments) === JSON.stringify(expected),
        ),
      );
    });
  }

  const JOINED = [
    [
      "a comment",
      "echo hi # \\\nrm -rf ~",
      ["echo hi # \\\nrm -rf ~", "echo hi # rm -rf ~"],
    ],
    ["no comment", "echo \\\nhi", ["echo \\\nhi", "echo hi"]],
    ["a plain line", "echo hi", ["echo hi"]],
  ];
  for (const [name, command, expected] of JOINED) {
    test(`line joins: ${name}`, () => {
      assert.deepEqual(joinedReadings(command), expected);
    });
  }
});

describe("the separator written after each segment", () => {
  const ROWS = [
    ["a semicolon", "a; b", ["a", "b"], [";", ""]],
    ["a new line", "a\nb", ["a", "b"], ["\n", ""]],
    ["and", "a && b", ["a", "b"], ["&&", ""]],
    ["or", "a || b", ["a", "b"], ["||", ""]],
    ["a pipe", "a | b", ["a", "b"], ["|", ""]],
    ["a pipe with stderr", "a |& b", ["a", "b"], ["|", ""]],
    ["a background job", "a & b", ["a", "b"], ["&", ""]],
    ["a new line after and", "a &&\n b", ["a", "b"], ["&&", ""]],
    ["a chain", "a && b || c; d", ["a", "b", "c", "d"], ["&&", "||", ";", ""]],
  ];
  for (const [name, command, segments, separators] of ROWS) {
    test(name, () => {
      const found = splitReadings(command).find(
        (reading) => JSON.stringify(reading) === JSON.stringify(segments),
      );
      assert.deepEqual(separatorsOf(found), separators);
    });
  }
});
