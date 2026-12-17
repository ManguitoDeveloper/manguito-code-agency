import { closeSync, fstatSync, openSync, readSync, statSync } from "node:fs";

const TAIL_BYTES = 2 * 1024 * 1024;
const SYSTEM_TEXT =
  /^\s*<(?:SYSTEM_MESSAGE|task-notification|system-reminder|artifact-content|command-|local-command)/;

export function isSystemText(text) {
  return SYSTEM_TEXT.test(String(text ?? ""));
}

export function statTranscript(path) {
  if (!path) return null;
  try {
    const stat = statSync(path);
    return stat.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : null;
  } catch {
    return null;
  }
}

function readTail(path) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    const text = buffer.toString("utf8");
    return length < size ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
}

export function readEntries(path) {
  if (!path) return [];
  try {
    return readTail(path)
      .split("\n")
      .flatMap((line) => {
        try {
          const parsed = JSON.parse(line);
          return parsed !== null && typeof parsed === "object" ? [parsed] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

function blocksText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  if (content.some((block) => block?.type === "tool_result")) return "";
  return content
    .filter((block) => block?.type === "text")
    .map((block) => block.text)
    .join("\n");
}

function entryRole(entry) {
  return entry.type ?? entry.role ?? entry.message?.role ?? "";
}

function entryText(entry) {
  return blocksText(entry.message?.content ?? entry.content ?? entry.text);
}

export function isHumanEntry(entry) {
  if (entryRole(entry) !== "user" || entry.isMeta || entry.isSidechain) {
    return false;
  }
  const origin = entry.origin?.kind;
  if (origin && origin !== "human") return false;
  const text = entryText(entry);
  return text.trim() !== "" && !isSystemText(text);
}

export function lastHumanEntry(entries) {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (isHumanEntry(entries[i])) {
      const stamp = Date.parse(
        entries[i].timestamp ?? entries[i].created_at ?? entries[i].createdAt,
      );
      return {
        text: entryText(entries[i]),
        timestampMs: Number.isNaN(stamp) ? null : stamp,
        index: i,
      };
    }
  }
  return null;
}

export function lastAssistantText(entries) {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const role = entryRole(entries[i]);
    if (role !== "assistant") continue;
    const text = entryText(entries[i]);
    if (text.trim() !== "") return text;
  }
  return "";
}

export function firstLine(text) {
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, "")
      .replace(/(\*\*|__|\*|_|`)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (line !== "") return line;
  }
  return "";
}

const AGENT_TOOLS = new Set(["Agent", "Task"]);
const QUESTION_TOOLS = new Set(["AskUserQuestion"]);

function contentBlocks(entry) {
  const content = entry.message?.content ?? entry.content;
  return Array.isArray(content) ? content : [];
}

export function turnToolResults(entries, fromIndex) {
  const names = new Map();
  for (const entry of entries) {
    if (entry.isSidechain) continue;
    for (const block of contentBlocks(entry)) {
      if (block?.type === "tool_use" && typeof block.id === "string") {
        names.set(block.id, block.name);
      }
    }
  }
  const found = { agent: false, answered: false };
  for (let i = fromIndex + 1; i < entries.length; i += 1) {
    if (entries[i].isSidechain) continue;
    for (const block of contentBlocks(entries[i])) {
      if (block?.type !== "tool_result" || block.is_error === true) continue;
      const name = names.get(block.tool_use_id);
      if (AGENT_TOOLS.has(name)) found.agent = true;
      if (QUESTION_TOOLS.has(name)) found.answered = true;
    }
  }
  return found;
}
