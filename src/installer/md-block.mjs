import { InstallerError } from "./confine.mjs";
import {
  applyBlock,
  beginMarker,
  endMarker,
} from "../../payload/core/lib/compiler/managed-block.mjs";

export { applyBlock };

export function locateBlock(text) {
  const lines = text.split("\n");
  const begins = [];
  const ends = [];
  let offset = 0;
  for (const line of lines) {
    const marker = line.trimEnd();
    if (marker === beginMarker) begins.push(offset);
    if (marker === endMarker) ends.push(offset + line.length);
    offset += line.length + 1;
  }
  if (begins.length === 0 && ends.length === 0) return null;
  if (begins.length !== 1 || ends.length !== 1 || begins[0] > ends[0]) {
    throw new InstallerError(
      "MD_UNBALANCED",
      "unbalanced or duplicated agency:begin / agency:end markers",
    );
  }
  return { start: begins[0], end: ends[0] };
}

export function extractBlock(text) {
  const found = locateBlock(text);
  return found === null ? null : text.slice(found.start, found.end);
}

export function stripBlock(text) {
  const found = locateBlock(text);
  if (found === null) return text;
  let before = text.slice(0, found.start);
  let after = text.slice(found.end);
  if (after.startsWith("\n")) after = after.slice(1);
  if (after === "" && before.endsWith("\n\n")) before = before.slice(0, -1);
  return before + after;
}

export function restoreMarkdown({ current, backup }) {
  const block = extractBlock(current);
  if (
    backup !== null &&
    block !== null &&
    applyBlock(backup, block) === current
  )
    return backup;
  return stripBlock(current);
}

export function hasLine(text, line) {
  return text.split("\n").some((candidate) => candidate.trim() === line);
}
