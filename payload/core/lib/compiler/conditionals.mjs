import { lookup } from "./kit.mjs";

const opener = /^<!-- if ([A-Za-z0-9_.-]+) -->$/;
const closer = "<!-- /if -->";
const listItem = /^\s*(?:[-*+]|\d+\.)\s/;

function isBlank(line) {
  return line.trim() === "";
}

export function trimBlankEdges(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && isBlank(lines[start])) start += 1;
  while (end > start && isBlank(lines[end - 1])) end -= 1;
  return lines.slice(start, end);
}

export function applyConditionals(text, kit, label) {
  const out = [];
  const seams = new Set();
  let block = null;
  let collapse = false;
  let afterClose = false;
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    const where = `${label} line ${index + 1}`;
    const open = opener.exec(trimmed);
    if (open) {
      if (block) throw new Error(`${where}: conditional blocks do not nest`);
      block = { keep: lookup(kit, open[1]) === true, base: out.length };
      if (out.length > 0 && isBlank(out[out.length - 1])) {
        seams.add(out.length - 1);
      }
      return;
    }
    if (trimmed === closer) {
      if (!block) throw new Error(`${where}: <!-- /if --> without an opener`);
      if (block.keep) {
        while (out.length > block.base && isBlank(out[out.length - 1])) {
          out.pop();
        }
      }
      block = null;
      collapse = true;
      afterClose = true;
      return;
    }
    if (trimmed.startsWith("<!-- if") || trimmed.startsWith("<!-- /if")) {
      throw new Error(`${where}: malformed conditional marker`);
    }
    if (block && !block.keep) return;
    if (block && out.length === block.base && isBlank(line)) return;
    if (collapse && isBlank(line) && out.length > 0) {
      if (isBlank(out[out.length - 1])) return;
    }
    if (afterClose && isBlank(line)) seams.add(out.length);
    if (!isBlank(line)) collapse = false;
    afterClose = false;
    out.push(line);
  });
  if (block) throw new Error(`${label}: <!-- if --> without <!-- /if -->`);
  const tight = out.filter(
    (line, index) =>
      !(
        seams.has(index) &&
        listItem.test(out[index - 1] ?? "") &&
        listItem.test(out[index + 1] ?? "")
      ),
  );
  return trimBlankEdges(tight).join("\n");
}
