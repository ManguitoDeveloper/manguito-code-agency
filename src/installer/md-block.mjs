import {
  applyBlock,
  extractBlock,
  hasLine,
  lineEnding,
  locateBlock,
} from "../../payload/core/lib/compiler/managed-block.mjs";

export { applyBlock, extractBlock, hasLine, locateBlock };

export function stripBlock(text) {
  const found = locateBlock(text);
  if (found === null) return text;
  let before = text.slice(0, found.start);
  let after = text.slice(found.end);
  const eol = lineEnding(text);
  if (after.startsWith(eol)) after = after.slice(eol.length);
  if (after === "" && before.endsWith(eol + eol)) {
    before = before.slice(0, -eol.length);
  }
  return before + after;
}

export function withoutBlock(text) {
  try {
    return stripBlock(text);
  } catch {
    return text;
  }
}

export function restoreMarkdown({ current, backup }) {
  const block = extractBlock(current);
  const original = backup === null ? null : withoutBlock(backup);
  if (
    original !== null &&
    block !== null &&
    applyBlock(original, block) === current
  )
    return original;
  return stripBlock(current);
}

export function isBlockOnly(text) {
  try {
    return locateBlock(text) !== null && stripBlock(text).trim() === "";
  } catch {
    return false;
  }
}
