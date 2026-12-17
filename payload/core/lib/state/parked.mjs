import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { confinedDir, splitCells } from "../hooks/gates/checklist.mjs";
import { readRegularFile } from "../hooks/regular-file.mjs";
import { stripUnprintable } from "../printable.mjs";

const DEFAULT_HUMAN_PLAN_DIR = ".agents/state/human-plan";
const MAX_TOPICS = 200;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_ROWS = 2000;
const MAX_LINES = 20;
const MAX_CELL_CHARS = 200;
const PARKED = "parked ";
const DATE = /^\d{4}-\d{2}-\d{2}/;

function cleaned(cell) {
  return stripUnprintable(cell ?? "")
    .trim()
    .slice(0, MAX_CELL_CHARS);
}

function parkedRow(topic, line) {
  if (!line.trimStart().startsWith("|")) return null;
  const cells = splitCells(line.trim());
  if (cells.length < 3 || !cells[2].startsWith(PARKED)) return null;
  const why = cleaned(cells[2]);
  const date = DATE.exec(why.slice(PARKED.length))?.[0] ?? "";
  return {
    topic,
    number: cleaned(cells[0]),
    idea: cleaned(cells[1]),
    why,
    date,
    release: cleaned(cells[3]),
  };
}

function topicNames(root) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .slice(0, MAX_TOPICS);
  } catch {
    return [];
  }
}

function readNextPaths(file) {
  try {
    if (!lstatSync(file).isFile()) return null;
  } catch {
    return null;
  }
  return readRegularFile(file, MAX_FILE_BYTES);
}

function byNewest(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.topic !== b.topic) return a.topic < b.topic ? -1 : 1;
  return 0;
}

export function listParked(workspace, kit) {
  const dir = kit?.gates?.checklist?.humanPlanDir ?? DEFAULT_HUMAN_PLAN_DIR;
  const root = confinedDir(workspace, dir);
  if (root === null) return [];
  const rows = [];
  for (const topic of topicNames(root)) {
    const text = readNextPaths(join(root, topic, "next-paths.md"));
    if (text === null) continue;
    for (const line of text.split("\n")) {
      const row = parkedRow(topic, line);
      if (row !== null) rows.push(row);
      if (rows.length >= MAX_ROWS) break;
    }
    if (rows.length >= MAX_ROWS) break;
  }
  return rows.sort(byNewest);
}

export function formatParked(rows) {
  if (rows.length === 0) return "Nothing is parked.\n";
  const lines = [`${rows.length} parked idea(s), newest first:`];
  for (const row of rows.slice(0, MAX_LINES)) {
    const release = row.release === "" ? "" : ` [${row.release}]`;
    lines.push(
      `${row.date || "no date"} ${row.topic} #${row.number}: ${row.idea}${release}`,
    );
  }
  if (rows.length > MAX_LINES) {
    lines.push(`and ${rows.length - MAX_LINES} more`);
  }
  return `${lines.join("\n")}\n`;
}
