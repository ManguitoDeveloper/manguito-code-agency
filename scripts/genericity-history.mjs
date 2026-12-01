import { execFileSync } from "node:child_process";
import { findMatches, root } from "../tests/helpers/genericity-patterns.mjs";

function git(args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
}

function hasCommits() {
  try {
    git(["rev-parse", "--verify", "--quiet", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

if (!hasCommits()) {
  console.log("No commits yet: nothing to scan.");
  process.exit(0);
}

const patch = git(["log", "-p", "--all", "--format=format:"]);
const messages = git(["log", "--all", "--format=%H%n%B"]);
const hits = [...new Set([...findMatches(patch), ...findMatches(messages)])];

const identities = new Set(
  git(["log", "--all", "--format=author: %an <%ae>%ncommitter: %cn <%ce>"])
    .split("\n")
    .filter(Boolean),
);
console.log("Commit identities (informational):");
for (const identity of [...identities].sort()) console.log(`  ${identity}`);

if (hits.length > 0) {
  console.error("History matches:");
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}
console.log("History clean.");
