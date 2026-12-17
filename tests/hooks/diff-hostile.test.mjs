import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { diffComments } from "../../payload/core/lib/hooks/diff.mjs";
import { changedFiles } from "../../payload/core/lib/git/worktree.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";
import { posixOnly } from "../helpers/platform.mjs";

const SL = "/".repeat(2);
const roots = [];
after(() =>
  roots.forEach((root) => rmSync(root, { recursive: true, force: true })),
);

function git(repo, ...args) {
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
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

function hostileRepo() {
  const root = makeTempDir("mca-diff-hostile-");
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.mjs"), "export const a = 1;\n");
  writeFileSync(join(repo, ".gitattributes"), "*.mjs diff=evil\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  const fsmonitorMarker = join(root, "fsmonitor-ran");
  const textconvMarker = join(root, "textconv-ran");
  const hook = join(root, "hook.sh");
  writeFileSync(hook, `#!/bin/sh\ntouch "${fsmonitorMarker}"\n`);
  chmodSync(hook, 0o755);
  const convert = join(root, "convert.sh");
  writeFileSync(convert, `#!/bin/sh\ntouch "${textconvMarker}"\ncat "$1"\n`);
  chmodSync(convert, 0o755);
  appendFileSync(
    join(repo, ".git", "config"),
    `[core]\n\tfsmonitor = ${hook}\n[diff "evil"]\n\ttextconv = ${convert}\n`,
  );
  writeFileSync(join(repo, "a.mjs"), `export const a = 1;\n${SL} fresh\n`);
  return { root, repo, fsmonitorMarker, textconvMarker };
}

test(
  "a hostile .git/config runs neither the fsmonitor hook nor a textconv filter",
  posixOnly("shell hooks"),
  () => {
    const world = hostileRepo();
    roots.push(world.root);
    const outcome = diffComments({ repo: world.repo, cwd: world.root });
    assert.equal(outcome.code, 1);
    assert.match(outcome.out, /a\.mjs:2/);
    assert.equal(existsSync(world.fsmonitorMarker), false);
    assert.equal(existsSync(world.textconvMarker), false);
  },
);

test(
  "an untracked link or FIFO is not read",
  posixOnly("symlink and mkfifo"),
  () => {
    const world = hostileRepo();
    roots.push(world.root);
    writeFileSync(join(world.root, "outside.mjs"), `${SL} outside\n`);
    symlinkSync(
      join(world.root, "outside.mjs"),
      join(world.repo, "linked.mjs"),
    );
    execFileSync("mkfifo", [join(world.repo, "pipe.mjs")]);
    const outcome = diffComments({ repo: world.repo, cwd: world.root });
    assert.doesNotMatch(outcome.out, /linked|pipe|outside/);
  },
);

function filterRepo(drivers = 1) {
  const world = hostileRepo();
  roots.push(world.root);
  const marker = join(world.root, "filter-ran");
  const script = join(world.root, "clean.sh");
  writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat\n`);
  chmodSync(script, 0o755);
  writeFileSync(join(world.repo, ".gitattributes"), "*.mjs filter=evil\n");
  let config = "";
  for (let n = 0; n < drivers; n += 1) {
    const name = n === 0 ? "evil" : `extra${n}`;
    config += `[filter "${name}"]\n\tclean = ${script}\n\tsmudge = ${script}\n\trequired = true\n`;
  }
  appendFileSync(join(world.repo, ".git", "config"), config);
  appendFileSync(join(world.repo, "a.mjs"), "export const b = 2;\n");
  return { ...world, marker };
}

test(
  "a configured filter driver never runs during the comment diff",
  posixOnly("shell hooks"),
  () => {
    const world = filterRepo();
    const outcome = diffComments({ repo: world.repo, cwd: world.root });
    assert.equal(outcome.code, 1);
    assert.equal(existsSync(world.marker), false);
  },
);

test(
  "a configured filter driver never runs while reading the status",
  posixOnly("shell hooks"),
  () => {
    const world = filterRepo();
    writeFileSync(join(world.repo, "a.mjs"), "export const a = 2;\n");
    const status = changedFiles(world.repo);
    assert.equal(status.error, null);
    assert.ok(status.entries.some((entry) => entry.path === "a.mjs"));
    assert.equal(existsSync(world.marker), false);
  },
);

test(
  "a repository with more than 16 filter drivers is refused",
  posixOnly("shell hooks"),
  () => {
    const world = filterRepo(18);
    const outcome = diffComments({ repo: world.repo, cwd: world.root });
    assert.equal(outcome.code, 2);
    assert.match(outcome.out, /more than 16 filter drivers/);
    assert.equal(changedFiles(world.repo).error !== null, true);
    assert.equal(existsSync(world.marker), false);
  },
);

test("a base ref that starts with a dash is refused and writes nothing", () => {
  const world = hostileRepo();
  roots.push(world.root);
  const target = join(world.root, "written.txt");
  const outcome = diffComments({
    repo: world.repo,
    cwd: world.root,
    base: `--output=${target}`,
  });
  assert.equal(outcome.code, 2);
  assert.match(outcome.out, /must not start with a dash/);
  assert.equal(existsSync(target), false);
});
