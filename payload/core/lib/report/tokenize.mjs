const WHITESPACE = new Set([" ", "\t", "\n", "\r", "\f"]);
const RAW_TEXT = new Set(["style", "title"]);
const isLetter = (char) => /^[A-Za-z]$/.test(char ?? "");

function skipSpace(text, from) {
  let at = from;
  while (at < text.length && WHITESPACE.has(text[at])) at += 1;
  return at;
}

function readAttributeName(text, from) {
  let at = from + 1;
  while (
    at < text.length &&
    !WHITESPACE.has(text[at]) &&
    text[at] !== "/" &&
    text[at] !== ">" &&
    text[at] !== "="
  ) {
    at += 1;
  }
  return { name: text.slice(from, at).toLowerCase(), end: at };
}

function readAttributeValue(text, from) {
  const first = text[from];
  if (first === '"' || first === "'") {
    const close = text.indexOf(first, from + 1);
    if (close === -1) return null;
    return { value: text.slice(from + 1, close), end: close + 1 };
  }
  let at = from;
  while (at < text.length && !WHITESPACE.has(text[at]) && text[at] !== ">") {
    at += 1;
  }
  return { value: text.slice(from, at), end: at };
}

function readAttributes(text, from) {
  const attrs = [];
  let at = from;
  for (;;) {
    while (at < text.length && (WHITESPACE.has(text[at]) || text[at] === "/")) {
      at += 1;
    }
    if (at >= text.length) return null;
    if (text[at] === ">") return { attrs, end: at + 1 };
    const named = readAttributeName(text, at);
    at = skipSpace(text, named.end);
    let value = "";
    if (text[at] === "=") {
      at = skipSpace(text, at + 1);
      const read = readAttributeValue(text, at);
      if (read === null) return null;
      value = read.value;
      at = read.end;
    }
    attrs.push({ name: named.name, value });
  }
}

function readTag(text, start, closing) {
  let at = start + (closing ? 2 : 1);
  const nameStart = at;
  while (
    at < text.length &&
    !WHITESPACE.has(text[at]) &&
    text[at] !== "/" &&
    text[at] !== ">"
  ) {
    at += 1;
  }
  const name = text.slice(nameStart, at).toLowerCase();
  const read = readAttributes(text, at);
  if (read === null) return null;
  return { name, closing, attrs: read.attrs, offset: start, end: read.end };
}

export function tokenize(text, from = 0) {
  const tags = [];
  const texts = [];
  const problems = [];
  const lower = text.toLowerCase();
  let at = from;
  for (;;) {
    const open = text.indexOf("<", at);
    if (open === -1) break;
    const next = text[open + 1];
    if (next === "!" || next === "?") {
      problems.push({ offset: open, rule: "markup-declaration" });
      at = open + 2;
      continue;
    }
    const closing = next === "/";
    const starts = closing ? isLetter(text[open + 2]) : isLetter(next);
    if (closing && !starts && text[open + 2] !== undefined) {
      problems.push({ offset: open, rule: "markup-declaration" });
    }
    if (!starts) {
      at = open + 1;
      continue;
    }
    const tag = readTag(text, open, closing);
    if (tag === null) {
      problems.push({ offset: open, rule: "unterminated-tag" });
      break;
    }
    tags.push(tag);
    at = tag.end;
    if (closing || !RAW_TEXT.has(tag.name)) continue;
    const close = lower.indexOf(`</${tag.name}`, at);
    if (close === -1) {
      problems.push({ offset: open, rule: "unterminated-element" });
      break;
    }
    texts.push({ name: tag.name, text: text.slice(at, close), offset: at });
    at = close;
  }
  return { tags, texts, problems };
}
