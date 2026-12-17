import { readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { git } from "../git.mjs";
import { relativePosix } from "../paths.mjs";
import { readRegularFile } from "../regular-file.mjs";
import { resolveInWorkspace } from "../../safe-path.mjs";
import {
  lastHumanEntry,
  readEntries,
  turnToolResults,
} from "../transcript.mjs";

const DAY_MS = 86_400_000;
const DEADLINE_MS = 3000;
const MAX_CHECKLIST_BYTES = 1024 * 1024;
const CLOSED =
  /^(?:done|waiting|skipped|replaced|cancelled|canceled|dropped|n\/a)\b/;
const OPT_OUT =
  "To turn this check off, set gates.checklist.enabled to false in .agents/kit.json or set AGENCY_SKIP_CHECKLIST=1.";

export function splitCells(line) {
  return line
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.replaceAll("\\|", "|").trim());
}

function isSeparator(cells) {
  return cells.every((cell) => /^:?-+:?$/.test(cell) || cell === "");
}

const RELEASE_WORDS = new Set(["released", "shipped"]);
const STATUS_WORDS = new Set([
  "skip",
  "skipped",
  "ship",
  "accept",
  "approved",
  "drop",
  "cancel",
  "pause",
  "stop",
  "done",
  "replace",
]);
const DONE_LINE = /\bDone:\s*(\d+)\s+of\s+(\d+)/i;
const MAX_WORDS_TEXT = 200_000;
const MAX_NAMED = 5;
const MAX_ISSUES = 10;
const STATUS_WORDS_HINT =
  "mark it skipped (why, who said), replaced (by what), stopped (what it left) or done (proof)";

function wordsOf(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z]+/);
}

function hasWord(text, words) {
  return wordsOf(text).some((word) => words.has(word));
}

function isClosed(status) {
  return CLOSED.test(status.replace(/^[^\p{L}]+/u, "").toLowerCase());
}

function parseSections(text) {
  const sections = [];
  let current = null;
  let column = -1;
  let inTable = false;
  const begin = (heading) => {
    current = { heading, done: null, released: false, rows: [] };
    if (hasWord(heading, RELEASE_WORDS)) current.released = true;
    sections.push(current);
  };
  begin("");
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("|")) {
      inTable = false;
      if (line.startsWith("#")) {
        begin(line.replace(/^#+\s*/, ""));
        continue;
      }
      const done = DONE_LINE.exec(line);
      if (done && current.done === null) {
        current.done = { n: Number(done[1]), m: Number(done[2]) };
      }
      if (hasWord(line, RELEASE_WORDS)) current.released = true;
      continue;
    }
    const cells = splitCells(line);
    if (!inTable) {
      inTable = true;
      column = cells.findIndex((cell) => cell.toLowerCase() === "status");
      continue;
    }
    if (column < 0 || isSeparator(cells)) continue;
    current.rows.push({
      label: (cells[0] ?? "").slice(0, 20),
      open: !isClosed(cells[column] ?? ""),
    });
  }
  return sections;
}

function openCount(sections) {
  return sections.reduce(
    (sum, section) => sum + section.rows.filter((row) => row.open).length,
    0,
  );
}

function sectionName(section) {
  return section.heading === ""
    ? "the top of the file"
    : `"${section.heading.slice(0, 60)}"`;
}

function topicIssues(topic) {
  const issues = [];
  for (const section of topic.sections) {
    const total = section.rows.length;
    if (total === 0) continue;
    const open = section.rows.filter((row) => row.open);
    const closed = total - open.length;
    const { done } = section;
    if (done !== null && (done.n !== closed || done.m !== total)) {
      issues.push(
        `${topic.path}: "Done: ${done.n} of ${done.m}" under ${sectionName(section)} disagrees with its rows (${closed} of ${total} closed). Write Done: ${closed} of ${total}.`,
      );
    }
    if (section.released && open.length > 0) {
      const labels = open.slice(0, MAX_NAMED).map((row) => row.label);
      issues.push(
        `${topic.path}: rows ${labels.join(", ")} are still open under ${sectionName(section)}, which says released or shipped. Mark each done (proof), skipped (why, who said), replaced (by what) or cancelled.`,
      );
    }
  }
  return issues;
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

export function confinedDir(workspace, rel) {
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

function loadTopics(ctx, deadline) {
  const { humanPlanDir = ".agents/state/human-plan" } = ctx.config;
  const root = confinedDir(ctx.workspace, humanPlanDir);
  if (root === null) return [];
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
    if (Date.now() >= deadline) break;
    const file = join(root, name, "CHECKLIST.md");
    try {
      const { mtimeMs } = statSync(file);
      const text = readRegularFile(file, MAX_CHECKLIST_BYTES);
      if (text === null) continue;
      found.push({
        name,
        file,
        mtimeMs,
        path: relativePosix(ctx.workspace, file) ?? file,
        sections: parseSections(text),
      });
    } catch {
      continue;
    }
  }
  return found;
}

function openInWindow(ctx, topics) {
  const windowDays = Number(ctx.config.windowDays ?? 10);
  const cutoff = Date.now() - windowDays * DAY_MS;
  return topics.filter(
    (topic) => topic.mtimeMs >= cutoff && openCount(topic.sections) > 0,
  );
}

function staleFromFiles(ctx, open, turnStartMs, deadline) {
  if (open.length === 0) return [];
  const limit = Math.max(
    turnStartMs ?? 0,
    ...open.map((topic) => topic.mtimeMs),
  );
  const newest = newestAcross(ctx.repoDirs(), limit, deadline);
  if (turnStartMs !== null && newest <= turnStartMs) return [];
  return open.filter((topic) => newest > topic.mtimeMs);
}

function named(topics) {
  return topics.map((topic) => ({ name: topic.name, path: topic.path }));
}

export function staleChecklists(
  ctx,
  { turnStartMs = null, deadlineMs = DEADLINE_MS } = {},
) {
  const deadline = Date.now() + deadlineMs;
  const open = openInWindow(ctx, loadTopics(ctx, deadline));
  return named(staleFromFiles(ctx, open, turnStartMs, deadline));
}

function turnOf(event) {
  const entries = readEntries(event.transcriptPath);
  const human = lastHumanEntry(entries);
  if (human === null) return { turnStartMs: null, reasons: [] };
  const results = turnToolResults(entries, human.index);
  const words = [
    ...new Set(
      wordsOf(human.text.slice(0, MAX_WORDS_TEXT)).filter((word) =>
        STATUS_WORDS.has(word),
      ),
    ),
  ];
  const reasons = [];
  if (results.agent) reasons.push("a subagent finished");
  if (results.answered) reasons.push("the owner answered a question");
  if (words.length > 0) {
    reasons.push(`the owner said ${words.slice(0, 3).join(", ")}`);
  }
  return { turnStartMs: human.timestampMs, reasons };
}

function inspectStop(event, ctx) {
  const deadline = Date.now() + DEADLINE_MS;
  const { turnStartMs, reasons } = turnOf(event);
  const topics = loadTopics(ctx, deadline);
  const open = openInWindow(ctx, topics);
  const changed = staleFromFiles(ctx, open, turnStartMs, deadline);
  const unsaved =
    turnStartMs !== null && reasons.length > 0
      ? open.filter(
          (topic) => topic.mtimeMs < turnStartMs && !changed.includes(topic),
        )
      : [];
  const issues = topics.flatMap(topicIssues).slice(0, MAX_ISSUES);
  return { changed, unsaved, reasons, issues };
}

function listing(stale) {
  return stale.map((topic) => `${topic.name} (${topic.path})`).join(", ");
}

function stopMessage({ changed, unsaved, reasons, issues }) {
  const lines = [];
  if (changed.length > 0) {
    lines.push(
      `Checklist out of date: files changed since the last update of ${listing(changed)}. Before ending the turn, mark each finished step done with proof, the running step running, and refresh the Done count and the Updated line. If a step ended without being finished, ${STATUS_WORDS_HINT}. If no step changed status, bump the Updated line.`,
    );
  }
  if (unsaved.length > 0) {
    lines.push(
      `Checklist not saved this turn although ${reasons.join(" and ")}: ${listing(unsaved)}. Update the affected rows: ${STATUS_WORDS_HINT}. Then bump the Updated line.`,
    );
  }
  if (issues.length > 0) {
    lines.push(`Checklist consistency:\n${issues.join("\n")}`);
  }
  lines.push(OPT_OUT);
  return lines.join("\n");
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
      const found = inspectStop(event, ctx);
      const hold = found.changed.length + found.unsaved.length > 0;
      if (!hold && found.issues.length === 0) return null;
      const action = hold && event.harness === "claude" ? "block" : "warn";
      return { action, message: stopMessage(found) };
    }
    if (!event.turnStart) return null;
    const stale = staleChecklists(ctx);
    if (stale.length === 0) return null;
    return { action: "warn", message: promptMessage(stale) };
  },
};
