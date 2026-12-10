import { readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { git } from "../git.mjs";
import { relativePosix } from "../paths.mjs";
import { readRegularFile } from "../regular-file.mjs";
import { resolveInWorkspace } from "../../safe-path.mjs";
import { lastHumanEntry, readEntries } from "../transcript.mjs";

const DAY_MS = 86_400_000;
const DEADLINE_MS = 3000;
const MAX_CHECKLIST_BYTES = 1024 * 1024;
const CLOSED = /^(?:done|waiting|skipped|cancelled|canceled|dropped|n\/a)\b/;
const OPT_OUT =
  "To turn this check off, set gates.checklist.enabled to false in .agents/kit.json or set AGENCY_SKIP_CHECKLIST=1.";

function splitCells(line) {
  return line
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.replaceAll("\\|", "|").trim());
}

function isSeparator(cells) {
  return cells.every((cell) => /^:?-+:?$/.test(cell) || cell === "");
}

function openRows(text) {
  const statuses = [];
  let column = -1;
  let inTable = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("|")) {
      inTable = false;
      continue;
    }
    const cells = splitCells(line);
    if (!inTable) {
      inTable = true;
      column = cells.findIndex((cell) => cell.toLowerCase() === "status");
      continue;
    }
    if (column < 0 || isSeparator(cells)) continue;
    statuses.push(cells[column] ?? "");
  }
  return statuses.filter(
    (status) => !CLOSED.test(status.replace(/^[^\p{L}]+/u, "").toLowerCase()),
  ).length;
}

function mtimeOf(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function changeTime(repo, entry) {
  const file = join(repo, entry.slice(3));
  const own = mtimeOf(file);
  if (own > 0 || !entry.slice(0, 2).includes("D")) return own;
  return mtimeOf(dirname(file));
}

function newestChange(repo, limit, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return 0;
  const out = git(
    repo,
    ["status", "--porcelain", "-z", "--untracked-files=all"],
    { timeout: remaining },
  );
  const entries = out.split("\0").filter(Boolean);
  let newest = 0;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (/[RC]/.test(entry.slice(0, 2))) i += 1;
    newest = Math.max(newest, changeTime(repo, entry));
    if (newest > limit) break;
  }
  return newest;
}

function newestAcross(repos, limit, deadline) {
  const ordered = repos
    .map((repo) => ({ repo, recent: mtimeOf(join(repo, ".git")) }))
    .sort((a, b) => b.recent - a.recent);
  let newest = 0;
  for (const { repo } of ordered) {
    if (Date.now() >= deadline || newest > limit) break;
    try {
      newest = Math.max(newest, newestChange(repo, limit, deadline));
    } catch {
      continue;
    }
  }
  return newest;
}

function confinedDir(workspace, rel) {
  if (rel.split(/[\\/]/).includes("..")) return null;
  try {
    const resolved = resolveInWorkspace(workspace, rel);
    const inside = relative(workspace, resolved);
    if (inside.startsWith("..") || isAbsolute(inside)) return null;
    return resolved;
  } catch {
    return null;
  }
}

function openTopics(root, cutoff) {
  let names;
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const found = [];
  for (const name of names) {
    const file = join(root, name, "CHECKLIST.md");
    try {
      const { mtimeMs } = statSync(file);
      if (
        mtimeMs >= cutoff &&
        openRows(readRegularFile(file, MAX_CHECKLIST_BYTES) ?? "") > 0
      ) {
        found.push({ name, file, mtimeMs });
      }
    } catch {
      continue;
    }
  }
  return found;
}

export function staleChecklists(
  ctx,
  { turnStartMs = null, deadlineMs = DEADLINE_MS } = {},
) {
  const deadline = Date.now() + deadlineMs;
  const { humanPlanDir = ".agents/state/human-plan" } = ctx.config;
  const root = confinedDir(ctx.workspace, humanPlanDir);
  if (root === null) return [];
  const windowDays = Number(ctx.config.windowDays ?? 10);
  const open = openTopics(root, Date.now() - windowDays * DAY_MS);
  if (open.length === 0) return [];
  const limit = Math.max(
    turnStartMs ?? 0,
    ...open.map((topic) => topic.mtimeMs),
  );
  const newest = newestAcross(ctx.repoDirs(), limit, deadline);
  if (turnStartMs !== null && newest <= turnStartMs) return [];
  return open
    .filter((topic) => newest > topic.mtimeMs)
    .map((topic) => ({
      name: topic.name,
      path: relativePosix(ctx.workspace, topic.file) ?? topic.file,
    }));
}

function turnStartOf(event) {
  const human = lastHumanEntry(readEntries(event.transcriptPath));
  return human?.timestampMs ?? null;
}

function listing(stale) {
  return stale.map((topic) => `${topic.name} (${topic.path})`).join(", ");
}

function stopMessage(stale) {
  return [
    `Checklist out of date: files changed since the last update of ${listing(stale)}. Before ending the turn, mark each finished step done with proof, the running step running, and refresh the Done count and the Updated line. If no step changed status, bump the Updated line.`,
    OPT_OUT,
  ].join("\n");
}

function promptMessage(stale) {
  return `Checklist out of date: ${listing(stale)} predates the latest file changes. Update it in the same turn as the next step that finishes.`;
}

export const checklist = {
  key: "checklist",
  events: ["prompt", "stop"],
  run(event, ctx) {
    if (event.subagent) return null;
    if (event.event === "stop") {
      if (event.continuation) return null;
      const stale = staleChecklists(ctx, { turnStartMs: turnStartOf(event) });
      if (stale.length === 0) return null;
      return {
        action: event.harness === "claude" ? "block" : "warn",
        message: stopMessage(stale),
      };
    }
    if (!event.turnStart) return null;
    const stale = staleChecklists(ctx);
    if (stale.length === 0) return null;
    return { action: "warn", message: promptMessage(stale) };
  },
};
