const keyPattern = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/;
const itemPattern = /^[ \t]+-(?:[ \t]+(.*))?$|^-(?:[ \t]+(.*))?$/;
const integerPattern = /^-?\d+$/;
const singleQuoted = /^'((?:[^']|'')*)'$/;
const literals = new Map([
  ["true", true],
  ["false", false],
  ["null", null],
]);

function fail(line, message) {
  throw new Error(`frontmatter line ${line}: ${message}`);
}

function splitInline(inner, line) {
  const items = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const char = inner[i];
    if (quote) {
      current += char;
      if (char === "\\" && quote === '"') current += inner[++i] ?? "";
      else if (char === quote) quote = null;
    } else if (char === ",") {
      items.push(current);
      current = "";
    } else {
      if (char === '"' || char === "'") quote = char;
      current += char;
    }
  }
  if (quote) fail(line, "unterminated quote in list");
  items.push(current);
  return items;
}

function parseScalar(raw, line) {
  const text = raw.trim();
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text);
    } catch {
      return fail(line, `invalid double-quoted string ${text}`);
    }
  }
  if (text.startsWith("'")) {
    const match = singleQuoted.exec(text);
    if (!match) fail(line, `invalid single-quoted string ${text}`);
    return match[1].replaceAll("''", "'");
  }
  if (literals.has(text)) return literals.get(text);
  if (integerPattern.test(text)) return Number(text);
  return text;
}

function parseInlineList(text, line) {
  if (!text.endsWith("]")) fail(line, "unterminated inline list");
  const inner = text.slice(1, -1);
  if (inner.trim() === "") return [];
  return splitInline(inner, line).map((item) => {
    if (item.trim() === "") fail(line, "empty list item");
    if (item.trim().startsWith("["))
      fail(line, "nested lists are not supported");
    return parseScalar(item, line);
  });
}

function parseValue(raw, line) {
  const text = raw.trim();
  return text.startsWith("[")
    ? parseInlineList(text, line)
    : parseScalar(text, line);
}

function applyLine(state, text, line) {
  if (text.trim() === "") return;
  const item = itemPattern.exec(text);
  if (item) {
    const value = item[1] ?? item[2] ?? "";
    if (state.open === null) fail(line, "list item without a key");
    if (value.trim() === "") fail(line, "empty list item");
    state.data[state.open].push(parseScalar(value, line));
    return;
  }
  const key = keyPattern.exec(text);
  if (!key) fail(line, `unsupported syntax: ${text}`);
  if (Object.hasOwn(state.data, key[1])) fail(line, `duplicate key ${key[1]}`);
  const raw = key[2] ?? "";
  if (raw.trim() === "") {
    state.data[key[1]] = [];
    state.open = key[1];
    state.blank.add(key[1]);
    return;
  }
  state.data[key[1]] = parseValue(raw, line);
  state.open = null;
}

export function parseFrontmatter(source) {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  if (lines[0] !== "---") {
    return { data: {}, body: lines.join("\n"), hasFrontmatter: false };
  }
  const close = lines.findIndex(
    (text, index) => index > 0 && text.trimEnd() === "---",
  );
  if (close === -1) fail(1, "missing closing ---");
  const state = { data: {}, open: null, blank: new Set() };
  for (let index = 1; index < close; index += 1) {
    applyLine(state, lines[index], index + 1);
  }
  for (const key of state.blank) {
    if (state.data[key].length === 0) state.data[key] = "";
  }
  return {
    data: state.data,
    body: lines.slice(close + 1).join("\n"),
    hasFrontmatter: true,
  };
}

function needsQuotes(text, inList) {
  return (
    text === "" ||
    text !== text.trim() ||
    literals.has(text) ||
    integerPattern.test(text) ||
    /^["'[]|^-(?: |$)/.test(text) ||
    /[\n\r]/.test(text) ||
    (inList && text.includes(","))
  );
}

function formatScalar(value, inList) {
  if (typeof value === "string") {
    return needsQuotes(value, inList) ? JSON.stringify(value) : value;
  }
  if (value === null || typeof value === "boolean") return String(value);
  if (Number.isInteger(value)) return String(value);
  throw new Error(`unsupported frontmatter value: ${String(value)}`);
}

function formatValue(value) {
  if (!Array.isArray(value)) return formatScalar(value, false);
  return `[${value.map((item) => formatScalar(item, true)).join(", ")}]`;
}

export function stringifyFrontmatter(data, body = "") {
  const lines = Object.entries(data).map(([key, value]) => {
    if (!keyPattern.test(`${key}: x`)) {
      throw new Error(`invalid frontmatter key: ${key}`);
    }
    return `${key}: ${formatValue(value)}`;
  });
  return `---\n${lines.join("\n")}${lines.length ? "\n" : ""}---\n${body}`;
}
