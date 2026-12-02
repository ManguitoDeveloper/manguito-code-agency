import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renameRetry } from "../fs-retry.mjs";
import { parseEntry } from "./entry.mjs";

export const MAX_INDEX_LINES = 200;

function oneLine(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function listEntryFiles(paths) {
  try {
    return readdirSync(paths.entries).filter((name) => name.endsWith(".md"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function loadSummary(paths, file) {
  const path = join(paths.entries, file);
  let data;
  try {
    ({ data } = parseEntry(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
  if (data.status === "superseded") return null;
  const slug = file.slice(0, -3);
  const mtime = statSync(path).mtime.toISOString();
  return {
    slug,
    title: oneLine(data.name || slug).replace(/[[\]]/g, " "),
    description: oneLine(data.description),
    updated: String(data.updated || data.created || mtime),
  };
}

export function renderIndex(paths) {
  const summaries = listEntryFiles(paths)
    .map((file) => loadSummary(paths, file))
    .filter((summary) => summary !== null)
    .sort(
      (a, b) =>
        b.updated.localeCompare(a.updated) || a.slug.localeCompare(b.slug),
    );
  const lines = summaries
    .slice(0, MAX_INDEX_LINES)
    .map(
      (s) =>
        `- [${s.title}](entries/${s.slug}.md)${s.description ? ` — ${s.description}` : ""}`,
    );
  return {
    text: lines.length ? `${lines.join("\n")}\n` : "",
    count: lines.length,
  };
}

export function writeIndex(paths) {
  const { text, count } = renderIndex(paths);
  const temp = `${paths.index}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(temp, text);
  renameRetry(temp, paths.index);
  return count;
}

export function entriesNewerThanIndex(paths) {
  const files = listEntryFiles(paths);
  if (files.length === 0) return false;
  let indexTime;
  try {
    indexTime = statSync(paths.index).mtimeMs;
  } catch {
    return true;
  }
  return files.some(
    (file) => statSync(join(paths.entries, file)).mtimeMs > indexTime,
  );
}
