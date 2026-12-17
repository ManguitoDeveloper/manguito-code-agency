import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { makeHookWorld } from "./hooks-fixture.mjs";

const worlds = [];
export const DAY_MS = 86_400_000;
export const OPEN = "| 1 | Build | lead | running |";
export const DONE = "| 1 | Build | lead | done (tests pass) |";
export const HEADER =
  "| # | Step | Owner | Status |\n| --- | --- | --- | --- |\n";

export function setAge(path, ageMs) {
  const then = new Date(Date.now() - ageMs);
  utimesSync(path, then, then);
}

export function world({
  kit,
  rows = [OPEN],
  text = null,
  checklistAge = 60_000,
  fileAge = 1000,
}) {
  const made = makeHookWorld({ kit });
  worlds.push(made);
  const repo = join(made.workspace, "alpha");
  rmSync(join(repo, ".git"), { recursive: true });
  execFileSync("git", ["init", "-q", repo]);
  appendFileSync(join(repo, ".git", "info", "exclude"), "ignored.txt\n");
  const topicDir = join(made.workspace, ".agents/state/human-plan/feature-x");
  mkdirSync(topicDir, { recursive: true });
  made.checklist = join(topicDir, "CHECKLIST.md");
  writeFileSync(made.checklist, text ?? `${HEADER}${rows.join("\n")}\n`);
  setAge(made.checklist, checklistAge);
  made.changed = join(repo, "src", "a.js");
  writeFileSync(made.changed, "x");
  setAge(made.changed, fileAge);
  return made;
}

export function cleanWorlds() {
  worlds.forEach((made) => made.cleanup());
}

export function stop(w, extra) {
  return w.run("claude", "stop", w.fixture("claude", "stop", extra));
}

export function prompt(w, extra) {
  return w.run("claude", "prompt", w.fixture("claude", "prompt", extra));
}
