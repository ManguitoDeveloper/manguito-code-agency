import { isDeepStrictEqual } from "node:util";

const WHITESPACE = new Set([" ", "\t", "\n", "\r"]);
const STOPS = new Set([",", "]", "}", ":", ...WHITESPACE]);

function skipSpace(text, from) {
  let at = from;
  while (at < text.length && WHITESPACE.has(text[at])) at += 1;
  return at;
}

function stringEnd(text, from) {
  let at = from + 1;
  while (at < text.length && text[at] !== '"') {
    at += text[at] === "\\" ? 2 : 1;
  }
  return at + 1;
}

function scanValue(text, from) {
  const at = skipSpace(text, from);
  const first = text[at];
  if (first === '"') return { end: stringEnd(text, at) };
  if (first === "[") return scanArray(text, at);
  if (first === "{") return scanObject(text, at);
  let end = at;
  while (end < text.length && !STOPS.has(text[end])) end += 1;
  return { end };
}

function scanArray(text, from) {
  let at = skipSpace(text, from + 1);
  while (at < text.length && text[at] !== "]") {
    at = skipSpace(text, scanValue(text, at).end);
    if (text[at] === ",") at = skipSpace(text, at + 1);
  }
  return { end: at + 1 };
}

function scanObject(text, from) {
  const members = [];
  let at = skipSpace(text, from + 1);
  while (at < text.length && text[at] !== "}") {
    const keyEnd = stringEnd(text, at);
    const key = JSON.parse(text.slice(at, keyEnd));
    const value = scanValue(text, skipSpace(text, keyEnd) + 1);
    members.push({ key, start: at, end: value.end, value });
    at = skipSpace(text, value.end);
    if (text[at] === ",") at = skipSpace(text, at + 1);
  }
  return { end: at + 1, members };
}

function memberRange(members, index) {
  const member = members[index];
  if (index < members.length - 1) {
    return [member.start, members[index + 1].start];
  }
  return [members[index - 1].end, member.end];
}

function locate(text, path) {
  const root = scanValue(text, 0);
  const chain = [root];
  const indexes = [];
  for (const key of path) {
    const node = chain.at(-1);
    const hits = (node.members ?? []).flatMap((member, index) =>
      member.key === key ? [index] : [],
    );
    if (hits.length !== 1) return null;
    indexes.push(hits[0]);
    chain.push(node.members[hits[0]].value);
  }
  return { chain, indexes };
}

function cutRange({ chain, indexes }) {
  let level = indexes.length - 1;
  while (level > 0 && chain[level].members.length === 1) level -= 1;
  const members = chain[level].members;
  if (members.length === 1) return null;
  return memberRange(members, indexes[level]);
}

export function removeJsonKey(text, path, expected) {
  try {
    const found = locate(text, path);
    if (found === null) return null;
    const range = cutRange(found);
    if (range === null) return null;
    const next = `${text.slice(0, range[0])}${text.slice(range[1])}`;
    return isDeepStrictEqual(JSON.parse(next), expected) ? next : null;
  } catch {
    return null;
  }
}
