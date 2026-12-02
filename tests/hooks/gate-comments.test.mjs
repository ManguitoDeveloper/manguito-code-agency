import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { agencyBin, makeHookWorld } from "../helpers/hooks-fixture.mjs";
import { onWindows } from "../helpers/platform.mjs";

const SL = "/".repeat(2);
const w = makeHookWorld({
  kit: { gates: { comments: { exclude: ["**/generated/**"] } } },
});
const repo = join(w.workspace, "beta");
let firstCommit;

function git(...args) {
  return execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { encoding: "utf8" },
  ).trim();
}

function gate(args, cwd = w.workspace) {
  return spawnSync(process.execPath, [agencyBin, "gate", "comments", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...w.env },
  });
}

before(() => {
  mkdirSync(join(repo, "src"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(
    join(repo, "src", "a.mjs"),
    `export const a = 1;\n${SL} old note\n`,
  );
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  firstCommit = git("rev-parse", "HEAD");
});
after(() => w.cleanup());

test("a clean working tree reports clean with exit 0", () => {
  const result = gate(["--diff", "beta"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^gate comments: clean, 0 changed file\(s\)/);
});

test("only added comments and casts are listed, old ones are not", () => {
  writeFileSync(
    join(repo, "src", "a.mjs"),
    `export const a = 1;\n${SL} old note\nexport const b = a as any;\n${SL} fresh note\n`,
  );
  writeFileSync(join(repo, "src", "new.py"), "x = 1\n# narrate\n");
  mkdirSync(join(repo, "generated"), { recursive: true });
  writeFileSync(join(repo, "generated", "g.mjs"), `${SL} generated\n`);
  writeFileSync(join(repo, "notes.md"), "plain\n");
  const result = gate(["--diff", "beta"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /2 comment\(s\), 1 cast\(s\)/);
  assert.match(result.stdout, /src\/a\.mjs:3 {2}\[cast\]/);
  assert.match(result.stdout, /src\/a\.mjs:4 {2}\[comment\]/);
  assert.match(result.stdout, /src\/new\.py:2 {2}\[comment\]/);
  assert.doesNotMatch(result.stdout, /old note|generated|notes\.md/);
});

test("output is capped to the first failures", () => {
  const many = Array.from({ length: 25 }, (_, i) => `${SL} note ${i}`).join(
    "\n",
  );
  writeFileSync(join(repo, "src", "many.mjs"), `${many}\n`);
  const result = gate(["--diff", repo]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /and \d+ more/);
  assert.ok(result.stdout.split("\n").length < 20);
});

test("an explicit base compares against that commit", () => {
  git("add", "-A");
  git("commit", "-q", "-m", "more");
  assert.equal(gate(["--diff", "beta"]).status, 0);
  const result = gate(["--diff", "beta", firstCommit]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, new RegExp(`vs ${firstCommit.slice(0, 10)}`));
});

test("without --diff the repository of the current folder is scanned", () => {
  const result = gate([], repo);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^gate comments: clean/);
});

const oddNames = [
  "my file.mjs",
  "caf\u00e9.mjs",
  ...(onWindows ? [] : ['quo"te.mjs']),
];

test("tracked and new files with spaces, accents or quotes are scanned", () => {
  for (const name of oddNames) {
    writeFileSync(join(repo, "src", name), "export const a = 1;\n");
  }
  git("add", "-A");
  git("commit", "-q", "-m", "odd names");
  for (const name of oddNames) {
    writeFileSync(
      join(repo, "src", name),
      `export const a = 1;\n${SL} tracked note\n`,
    );
  }
  writeFileSync(
    join(repo, "src", "new caf\u00e9.mjs"),
    `${SL} untracked note\n`,
  );
  const result = gate(["--diff", "beta"]);
  assert.equal(result.status, 1);
  assert.match(
    result.stdout,
    new RegExp(`${oddNames.length + 1} comment\\(s\\)`),
  );
  for (const name of [...oddNames, "new caf\u00e9.mjs"]) {
    assert.ok(result.stdout.includes(`src/${name}:`), name);
  }
});

test("a bare run from a non-git folder prints one line naming --diff <repo>", () => {
  const result = gate([]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim().split("\n").length, 1);
  assert.match(result.stderr, /not a git repository; run .*--diff <repo>/);
});

test("bad input exits 2", () => {
  assert.equal(gate([]).status, 2);
  assert.equal(gate(["beta"]).status, 2);
  assert.equal(gate(["--diff", "missing-folder"]).status, 2);
  assert.equal(gate(["--diff", w.home]).status, 2);
  assert.equal(
    spawnSync(process.execPath, [agencyBin, "gate", "other"], {
      encoding: "utf8",
    }).status,
    2,
  );
});
