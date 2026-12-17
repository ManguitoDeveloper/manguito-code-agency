import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realCore } from "./compiler-fixture.mjs";
import { makeTempDir } from "./temp-dir.mjs";

export const coreDir = realCore;

export const kitWith = (git = {}) => ({ rules: { git } });

export function repoWith(files = {}, { git = false } = {}) {
  const dir = makeTempDir("mca-commit-repo-");
  if (git) execFileSync("git", ["init", "-q", "-b", "main", dir]);
  else mkdirSync(join(dir, ".git"));
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  return dir;
}

export function plantHook(dir, rel, { executable = true } = {}) {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, "#!/bin/sh\nexit 0\n");
  chmodSync(abs, executable ? 0o755 : 0o644);
  return abs;
}
