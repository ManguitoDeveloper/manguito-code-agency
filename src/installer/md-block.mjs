import {
  applyBlock,
  extractBlock,
  hasLine,
  locateBlock,
} from "../../payload/core/lib/compiler/managed-block.mjs";

export { applyBlock, extractBlock, hasLine, locateBlock };

export function stripBlock(text) {
  const found = locateBlock(text);
  if (found === null) return text;
  let before = text.slice(0, found.start);
  let after = text.slice(found.end);
  if (after.startsWith("\n")) after = after.slice(1);
  if (after === "" && before.endsWith("\n\n")) before = before.slice(0, -1);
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
