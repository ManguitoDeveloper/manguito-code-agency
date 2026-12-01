import { execFileSync } from "node:child_process";
import { findMatches, selfFiles } from "./genericity-patterns.mjs";

export function git(repo, args) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
}

export function hasCommits(repo) {
  try {
    git(repo, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

export function scanHistory(repo) {
  const excludes = selfFiles.map((file) => `:(exclude)${file}`);
  const patch = git(repo, [
    "log",
    "-p",
    "--all",
    "--format=format:",
    "--",
    ".",
    ...excludes,
  ]);
  const messages = git(repo, ["log", "--all", "--format=%H%n%B"]);
  return [...new Set([...findMatches(patch), ...findMatches(messages)])];
}

export function commitIdentities(repo) {
  const lines = git(repo, [
    "log",
    "--all",
    "--format=author: %an <%ae>%ncommitter: %cn <%ce>",
  ]);
  return [...new Set(lines.split("\n").filter(Boolean))].sort();
}
