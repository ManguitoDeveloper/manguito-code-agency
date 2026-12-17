import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runGitCommand } from "../../payload/core/lib/git/cli.mjs";
import { makeWorkspace } from "./compiler-fixture.mjs";
import { makeTempDir } from "./temp-dir.mjs";

const IDENTITY = [
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.com",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "protocol.file.allow=always",
];

export function gitIn(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...IDENTITY, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function putFile(dir, rel, text) {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
  return abs;
}

export function makeGitWorld({ kit = {}, name = "alpha" } = {}) {
  const workspace = makeWorkspace({ kit });
  const remote = makeTempDir("mca-remote-");
  const repo = join(workspace, name);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  gitIn(repo, "remote", "add", "origin", remote);
  putFile(repo, "README.md", "hello\n");
  gitIn(repo, "add", "--", "README.md");
  gitIn(repo, "commit", "-q", "-m", "chore: init");
  gitIn(repo, "push", "-q", "-u", "origin", "main");
  gitIn(repo, "remote", "set-head", "origin", "main");
  const world = {
    workspace,
    remote,
    repo,
    name,
    git: (...args) => gitIn(repo, ...args),
    put: (rel, text) => putFile(repo, rel, text),
    commit(rel, text, message) {
      putFile(repo, rel, text);
      gitIn(repo, "add", "--", rel);
      gitIn(repo, "commit", "-q", "-m", message);
    },
    task(branch = "feat/x") {
      gitIn(repo, "switch", "-q", "-c", branch);
    },
    run(argv, { cwd = workspace } = {}) {
      const out = [];
      const err = [];
      const code = runGitCommand([...argv, "--workspace", workspace], {
        cwd,
        write: (text) => out.push(text),
        writeErr: (text) => err.push(text),
      });
      return { code, out: out.join(""), err: err.join("") };
    },
    check(mode, { target = name, extra = [] } = {}) {
      return world.run(["check", target, "--for", mode, ...extra]);
    },
    cleanup() {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(remote, { recursive: true, force: true });
    },
  };
  return world;
}

export function verdictOf(output, check) {
  const line = output
    .split("\n")
    .find((text) => text.split(" ")[1] === `${check}:`);
  if (line === undefined) return null;
  return line.split(" ")[0];
}
