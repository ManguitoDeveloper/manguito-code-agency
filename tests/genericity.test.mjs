import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  findMatches,
  root,
  selfFiles,
} from "./helpers/genericity-patterns.mjs";

function trackedTextFiles() {
  const out = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  return out.split("\0").filter((file) => file && !selfFiles.includes(file));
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

const nonEmails = [
  ["claude import", "@AGENTS.md"],
  ["diff line import", "+@AGENTS.md"],
  ["memory import", "@.agents/memory/MEMORY.md"],
  ["plus local part", "+@x.md"],
  ["scoped package", "@scope/pkg"],
  ["scoped package with dot", "@scope/pkg.name"],
];

for (const [label, sample] of nonEmails) {
  test(`email pattern ignores ${label}`, () => {
    assert.deepEqual(findMatches(sample), []);
  });
}

const realEmails = [
  ["plain", "someone@corp.io"],
  ["plus tag", "first.last+tag@sub.corp.io"],
  ["in a diff line", "+contact: someone@corp.io"],
];

for (const [label, sample] of realEmails) {
  test(`email pattern catches ${label}`, () => {
    assert.ok(findMatches(sample).some((hit) => hit.startsWith("email:")));
  });
}
