const MAX_DEPTH = 12;
const MAX_LINES = 5000;
const INTEGER = /^-?[0-9]+$/;
const NUMERIC_START = /^[-+.]?[0-9]/;
const RESERVED_START = new Set([
  "&",
  "*",
  "!",
  "|",
  ">",
  "?",
  "%",
  "@",
  "`",
  "{",
  "}",
  "]",
  ",",
]);
const DOUBLE_ESCAPES = new Map([
  ["\\", "\\"],
  ['"', '"'],
  ["/", "/"],
  ["n", "\n"],
  ["t", "\t"],
]);

class Outside extends Error {}

function reject() {
  throw new Outside();
}

function stripComment(text) {
  let quote = null;
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at];
    if (quote === "'") {
      if (ch === "'") quote = null;
    } else if (quote === '"') {
      if (ch === "\\") at += 1;
      else if (ch === '"') quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "#" && (at === 0 || text[at - 1] === " ")) {
      return text.slice(0, at);
    }
  }
  return text;
}

function toLines(text) {
  const lines = [];
  const raw = text.split("\n");
  if (raw.length > MAX_LINES) reject();
  let first = true;
  for (const line of raw) {
    const body = stripComment(line.replace(/\r$/, "")).trimEnd();
    if (body.trim() === "") continue;
    if (body.includes("\t")) reject();
    if (body.startsWith("---") || body.startsWith("...")) {
      if (body === "---" && first) {
        first = false;
        continue;
      }
      reject();
    }
    first = false;
    const indent = body.length - body.trimStart().length;
    lines.push({ indent, text: body.trimStart() });
  }
  return lines;
}

function readSingle(text, at) {
  let out = "";
  for (let i = at + 1; i < text.length; i += 1) {
    if (text[i] === "'") {
      if (text[i + 1] === "'") {
        out += "'";
        i += 1;
      } else {
        return { value: out, end: i + 1 };
      }
    } else {
      out += text[i];
    }
  }
  return reject();
}

function readDouble(text, at) {
  let out = "";
  for (let i = at + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      const mapped = DOUBLE_ESCAPES.get(text[i + 1]);
      if (mapped === undefined) reject();
      out += mapped;
      i += 1;
    } else if (ch === '"') {
      return { value: out, end: i + 1 };
    } else {
      out += ch;
    }
  }
  return reject();
}

function plainValue(text) {
  if (text === "" || text === "~" || text === "null") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  if (INTEGER.test(text)) return Number.parseInt(text, 10);
  if (NUMERIC_START.test(text)) reject();
  return text;
}

function checkPlain(text) {
  if (RESERVED_START.has(text[0]) || text === "-" || text.startsWith("- ")) {
    reject();
  }
  if (text.includes(": ") || text.endsWith(":")) reject();
}

function readFlowItem(text, at, depth) {
  if (depth > MAX_DEPTH) reject();
  const ch = text[at];
  if (ch === "[") return readFlowSequence(text, at, depth + 1);
  if (ch === "'") return readSingle(text, at);
  if (ch === '"') return readDouble(text, at);
  let end = at;
  while (end < text.length && text[end] !== "," && text[end] !== "]") {
    end += 1;
  }
  const raw = text.slice(at, end).trim();
  if (raw !== "") checkPlain(raw);
  return { value: plainValue(raw), end };
}

function skipSpaces(text, at) {
  let next = at;
  while (text[next] === " ") next += 1;
  return next;
}

function readFlowSequence(text, at, depth) {
  const items = [];
  let cursor = skipSpaces(text, at + 1);
  if (text[cursor] === "]") return { value: items, end: cursor + 1 };
  for (;;) {
    const item = readFlowItem(text, cursor, depth);
    items.push(item.value);
    cursor = skipSpaces(text, item.end);
    if (text[cursor] === "]") return { value: items, end: cursor + 1 };
    if (text[cursor] !== ",") reject();
    cursor = skipSpaces(text, cursor + 1);
    if (text[cursor] === "]") return { value: items, end: cursor + 1 };
  }
}

function scalarOf(text) {
  const ch = text[0];
  if (ch === "[") {
    const read = readFlowSequence(text, 0, 1);
    if (read.end !== text.length) reject();
    return read.value;
  }
  if (ch === "'" || ch === '"') {
    const read = ch === "'" ? readSingle(text, 0) : readDouble(text, 0);
    if (read.end !== text.length) reject();
    return read.value;
  }
  checkPlain(text);
  return plainValue(text);
}

function splitKey(text) {
  const ch = text[0];
  if (ch === "'" || ch === '"') {
    const read = ch === "'" ? readSingle(text, 0) : readDouble(text, 0);
    if (text[read.end] !== ":") reject();
    return { key: read.value, rest: text.slice(read.end + 1).trim() };
  }
  const colon = text.indexOf(":");
  if (colon < 1) reject();
  if (colon + 1 < text.length && text[colon + 1] !== " ") reject();
  const key = text.slice(0, colon);
  checkPlain(key);
  return { key, rest: text.slice(colon + 1).trim() };
}

function parseBlock(lines, start, indent, depth) {
  if (depth > MAX_DEPTH) reject();
  const first = lines[start];
  if (first.text === "-" || first.text.startsWith("- ")) {
    return parseSequence(lines, start, indent, depth);
  }
  return parseMapping(lines, start, indent, depth);
}

function parseSequence(lines, start, indent, depth) {
  const items = [];
  let at = start;
  while (at < lines.length && lines[at].indent === indent) {
    const line = lines[at];
    if (!(line.text === "-" || line.text.startsWith("- "))) break;
    const rest = line.text.slice(1).trim();
    at += 1;
    if (rest === "") {
      const nested = lines[at];
      if (nested === undefined || nested.indent <= indent) {
        items.push(null);
      } else {
        const read = parseBlock(lines, at, nested.indent, depth + 1);
        items.push(read.value);
        at = read.next;
      }
    } else {
      items.push(scalarOf(rest));
    }
  }
  return { value: items, next: at };
}

function parseMapping(lines, start, indent, depth) {
  const map = Object.create(null);
  let at = start;
  while (at < lines.length && lines[at].indent === indent) {
    const line = lines[at];
    if (line.text === "-" || line.text.startsWith("- ")) break;
    const { key, rest } = splitKey(line.text);
    if (key === "__proto__" || key in map) reject();
    at += 1;
    if (rest !== "") {
      map[key] = scalarOf(rest);
      continue;
    }
    const nested = lines[at];
    const sameIndentList =
      nested !== undefined &&
      nested.indent === indent &&
      (nested.text === "-" || nested.text.startsWith("- "));
    if (nested === undefined || (nested.indent <= indent && !sameIndentList)) {
      map[key] = null;
    } else {
      const read = parseBlock(lines, at, nested.indent, depth + 1);
      map[key] = read.value;
      at = read.next;
    }
  }
  return { value: map, next: at };
}

export function parseYamlSubset(text) {
  try {
    const lines = toLines(text);
    if (lines.length === 0) return { ok: true, value: Object.create(null) };
    const read = parseBlock(lines, 0, lines[0].indent, 0);
    if (read.next !== lines.length) return { ok: false };
    return { ok: true, value: read.value };
  } catch (error) {
    if (error instanceof Outside) return { ok: false };
    throw error;
  }
}
