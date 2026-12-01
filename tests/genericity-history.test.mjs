import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { git, scanHistory } from "./helpers/genericity-history.mjs";
import { selfFiles } from "./helpers/genericity-patterns.mjs";

const sample = "/Users/someone/project and someone@corp.io";
let repo;

function commitFile(file, content) {
  const target = join(repo, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  git(repo, ["add", "--all"]);
  git(repo, ["commit", "--quiet", "-m", "chore: add file"]);
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "mca-history-"));
  git(repo, ["init", "--quiet", "-b", "main"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

for (const file of selfFiles) {
  test(`a patch touching only ${file} does not fail`, () => {
    commitFile(file, sample);
    assert.deepEqual(scanHistory(repo), []);
  });
}

test("a patch touching another file with the same sample fails", () => {
  commitFile(selfFiles[0], sample);
  commitFile("src/other.mjs", sample);
  const hits = scanHistory(repo);
  assert.ok(hits.includes("macOS home path"));
  assert.ok(hits.includes("email: someone@corp.io"));
});
