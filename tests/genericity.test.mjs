import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findMatches, root } from "./helpers/genericity-patterns.mjs";

const self = "tests/genericity.test.mjs";

function trackedTextFiles() {
  const out = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  return out.split("\0").filter((file) => file && file !== self);
}

function readText(file) {
  const buffer = readFileSync(join(root, file));
  return buffer.includes(0) ? null : buffer.toString("utf8");
}

test("no personal, employer or secret data in repo files", () => {
  const offenders = [];
  for (const file of trackedTextFiles()) {
    const text = readText(file);
    if (text === null) continue;
    for (const hit of findMatches(text)) offenders.push(`${file}: ${hit}`);
  }
  assert.deepEqual(offenders, []);
});

const samples = [
  ["home path", "/Users/someone/project"],
  ["linux home", "/home/someone/project"],
  ["email", "someone@corp.io"],
  ["github token", `ghp_${"a".repeat(36)}`],
  ["aws key", `AKIA${"A".repeat(16)}`],
  ["private key", `${"-".repeat(5)}BEGIN RSA PRIVATE KEY${"-".repeat(5)}`],
];

for (const [label, sample] of samples) {
  test(`generic patterns catch ${label}`, () => {
    assert.ok(findMatches(sample).length > 0);
  });
}

test("allowlisted emails pass", () => {
  assert.deepEqual(findMatches("dev@example.com"), []);
});
