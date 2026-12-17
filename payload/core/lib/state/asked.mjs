import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { ensureHooksDir, hooksDir, isPrivateDir } from "../hooks/queue.mjs";
import { readRegularFile } from "../hooks/regular-file.mjs";
import { stripUnprintable } from "../printable.mjs";

export const SLASH_ONLY = ["handoff", "cost", "park", "stop"];

const PLAIN_PHRASES = {
  checkpoint: [
    "checkpoint",
    "make a checkpoint",
    "commit this locally",
    "local commit",
  ],
  draft: ["make a draft", "open a draft", "draft pr", "draft pull request"],
  ship: [
    "ship",
    "ship it",
    "ship this",
    "push it",
    "open the pr",
    "open a pr",
    "open the pull request",
  ],
};

export const INTENTS = [...SLASH_ONLY, ...Object.keys(PLAIN_PHRASES)];

const MAX_MESSAGE_CHARS = 4000;
const MAX_RECORD_BYTES = 4096;
const MAX_MATCHED_CHARS = 64;
const MAX_EXTRA_PHRASES = 20;
const MAX_PHRASE_WORDS = 6;
const MAX_WORD_CHARS = 32;
const MAX_SCAN_ENTRIES = 500;
const FRESH_MS = 10 * 60_000;
const STALE_MS = 24 * 60 * 60_000;
const FILLERS = new Set(["ok", "okay", "yes", "please", "go", "now"]);
const TRAILERS = new Set(["please", "now"]);
const PASSING = new Set([
  "ok",
  "okay",
  "yes",
  "thanks",
  "thank",
  "you",
  "great",
  "cool",
  "go",
  "please",
  "now",
]);
const APPROVALS = new Set([
  "great",
  "perfect",
  "nice",
  "good",
  "awesome",
  "cool",
  "looks",
  "lgtm",
  "sounds",
  "thanks",
  "thank",
  "you",
  "ahead",
  "and",
  "lets",
  "let's",
  "then",
  "alright",
  "fine",
  "so",
  "right",
]);
const MAX_LEAD_WORDS = 4;
const SLASH_MARK = "/";
const QUOTE_LINE_MARK = ">";
const WORD_SPLIT = /[\s\u200b-\u200d\u2060\ufeff\u2014\u2013,;\u2026]+/u;
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu;
const SENTENCE_ENDS = new Set([".", "!", "?", ";", "\n", "\u2026"]);
const QUOTE_CLOSERS = new Map([
  ['"', '"'],
  ["`", "`"],
  ["“", "”"],
]);
const FENCE_LINE = /^ {0,3}(?:(`{3,})[^`]*$|(~{3,}))/;
const SESSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORD_CHAR = /[\p{L}\p{N}']/u;
const RECORD_NAME = /^[0-9a-f]{32}\.json$/;

function tokens(text) {
  const words = [];
  for (const raw of text.split(WORD_SPLIT)) {
    let start = 0;
    let end = raw.length;
    while (start < end && !WORD_CHAR.test(raw[start])) start += 1;
    while (end > start && !WORD_CHAR.test(raw[end - 1])) end -= 1;
    if (end > start) words.push(raw.slice(start, end));
  }
  return words;
}

function dropQuoted(text) {
  let kept = "";
  let closer = "";
  for (const char of text) {
    if (closer !== "") {
      if (char === closer) closer = "";
      continue;
    }
    const close = QUOTE_CLOSERS.get(char);
    if (close === undefined) {
      kept += char;
      continue;
    }
    closer = close;
    kept += " ";
  }
  return kept;
}

function dropFenced(text) {
  const kept = [];
  let fence = "";
  for (const line of text.split("\n")) {
    const found = FENCE_LINE.exec(line);
    const mark = found === null ? "" : (found[1] ?? found[2]);
    if (fence === "") {
      if (mark === "") kept.push(line);
      else fence = mark;
    } else if (mark.startsWith(fence[0]) && mark.length >= fence.length) {
      fence = "";
    }
  }
  return kept.join("\n");
}

function statements(text) {
  const found = [];
  let current = "";
  let previous = "";
  for (const char of text) {
    if (!SENTENCE_ENDS.has(char)) {
      current += char;
      previous = char;
      continue;
    }
    if (char !== "?") found.push(current);
    if (char === "?" && previous === "!" && current === "") found.pop();
    current = "";
    previous = char;
  }
  found.push(current);
  return found;
}

function hasSlashWord(sentence) {
  return sentence.split(WORD_SPLIT).some((word) => word.startsWith(SLASH_MARK));
}

function sentenceWords(sentence) {
  const words = tokens(sentence);
  let start = 0;
  while (start < words.length && FILLERS.has(words[start])) start += 1;
  const rest = words.slice(start);
  if (rest.length > 0 && hasSlashWord(sentence)) {
    return [SLASH_MARK, ...rest];
  }
  return rest;
}

function imperatives(head) {
  const found = [];
  for (const line of dropQuoted(head.toLowerCase()).split("\n")) {
    const lead = line.trimStart();
    if (lead.startsWith(QUOTE_LINE_MARK)) continue;
    if (lead.startsWith(SLASH_MARK)) {
      const words = tokens(line);
      if (words.length > 0) found.push([SLASH_MARK, ...words]);
      continue;
    }
    for (const sentence of statements(line))
      found.push(sentenceWords(sentence));
  }
  return found.filter((words) => words.length > 0);
}

function slashIntents(head) {
  const visible = dropQuoted(dropFenced(head).toLowerCase());
  const lines = visible.split("\n").map((line) => line.trimStart());
  return INTENTS.filter((intent) => {
    const command = `/agency-${intent}`;
    return lines.some((line) => {
      if (!line.startsWith(command)) return false;
      return line.length === command.length || /\s/.test(line[command.length]);
    });
  });
}

function phraseWords(phrase) {
  if (typeof phrase !== "string") return null;
  const words = tokens(phrase.toLowerCase());
  if (words.length === 0 || words.length > MAX_PHRASE_WORDS) return null;
  if (words.some((word) => word.length > MAX_WORD_CHARS)) return null;
  return words;
}

function phrasesFor(intent, extra) {
  const own = PLAIN_PHRASES[intent].map(phraseWords);
  const added =
    extra !== null && typeof extra === "object" && Object.hasOwn(extra, intent)
      ? extra[intent]
      : [];
  const more = Array.isArray(added)
    ? added.slice(0, MAX_EXTRA_PHRASES).map(phraseWords)
    : [];
  return [...own, ...more]
    .filter((words) => words !== null)
    .sort((a, b) => b.length - a.length);
}

function endsOpen(tail, lead, repoNames) {
  const rest = [...tail];
  while (rest.length > 0 && TRAILERS.has(rest[rest.length - 1])) rest.pop();
  if (rest.length === 0) return true;
  return lead === 0 && rest.length === 1 && repoNames.has(rest[0]);
}

function opens(words, phrase, repoNames) {
  for (let lead = 0; lead <= MAX_LEAD_WORDS; lead += 1) {
    if (phrase.every((word, at) => words[lead + at] === word)) {
      return endsOpen(words.slice(lead + phrase.length), lead, repoNames);
    }
    if (!APPROVALS.has(words[lead])) return false;
  }
  return false;
}

function retracts(words) {
  return !words.every((word) => PASSING.has(word));
}

function repoWords(repoNames) {
  const names = new Set();
  for (const name of Array.isArray(repoNames) ? repoNames : []) {
    const words = tokens(String(name).toLowerCase());
    if (words.length === 1) names.add(words[0]);
  }
  return names;
}

export function classifyMessage(message, extraPhrases = null, repoNames = []) {
  const head = String(message ?? "")
    .slice(0, MAX_MESSAGE_CHARS)
    .replace(INVISIBLE, "");
  const repos = repoWords(repoNames);
  const matched = {};
  for (const intent of slashIntents(head))
    matched[intent] = `/agency-${intent}`;
  const sentences = imperatives(head);
  const plain = [];
  for (const intent of Object.keys(PLAIN_PHRASES)) {
    if (Object.hasOwn(matched, intent)) continue;
    for (const phrase of phrasesFor(intent, extraPhrases)) {
      const at = sentences.findIndex((words) => opens(words, phrase, repos));
      if (at === -1) continue;
      plain.push({ intent, text: phrase.join(" "), at });
      break;
    }
  }
  const spoken = new Set(plain.map((hit) => hit.at));
  for (const hit of plain) {
    const later = sentences.filter(
      (words, at) => at > hit.at && !spoken.has(at),
    );
    if (!later.some(retracts)) matched[hit.intent] = hit.text;
  }
  return {
    intents: INTENTS.filter((intent) => Object.hasOwn(matched, intent)),
    matched,
  };
}

export function canonicalWorkspace(workspace) {
  try {
    return realpathSync.native(workspace);
  } catch {
    return resolve(workspace);
  }
}

export function recordKey(sessionId, workspace) {
  return createHash("sha256")
    .update(`${sessionId}\n${canonicalWorkspace(workspace)}`)
    .digest("hex")
    .slice(0, 32);
}

function askedDirFor(env, { create }) {
  if (!create) {
    const dir = join(hooksDir(env), "asked");
    return isPrivateDir(dir) ? dir : null;
  }
  const parent = ensureHooksDir(env);
  if (parent === null) return null;
  const dir = join(parent, "asked");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    return null;
  }
  return isPrivateDir(dir) ? dir : null;
}

function sweep(dir, now) {
  let names;
  try {
    names = readdirSync(dir).slice(0, MAX_SCAN_ENTRIES);
  } catch {
    return;
  }
  for (const name of names) {
    try {
      const path = join(dir, name);
      if (now - lstatSync(path).mtimeMs > STALE_MS) unlinkSync(path);
    } catch {
      continue;
    }
  }
}

function removeRecord(path) {
  try {
    unlinkSync(path);
  } catch {
    return;
  }
}

function boundedMatched(matched) {
  const bounded = {};
  for (const [intent, phrase] of Object.entries(matched)) {
    bounded[intent] = stripUnprintable(phrase).slice(0, MAX_MATCHED_CHARS);
  }
  return bounded;
}

export function recordAsk({
  env,
  sessionId,
  workspace,
  message,
  extraPhrases = null,
  repoNames = [],
  now = Date.now(),
}) {
  const dir = askedDirFor(env, { create: true });
  if (dir === null) return false;
  const root = canonicalWorkspace(workspace);
  const path = join(dir, `${recordKey(sessionId, root)}.json`);
  const { intents, matched } = classifyMessage(
    message,
    extraPhrases,
    repoNames,
  );
  if (intents.length === 0) {
    removeRecord(path);
    return true;
  }
  const body = JSON.stringify({
    v: 1,
    intents,
    matched: boundedMatched(matched),
    at: now,
    workspace: root,
  });
  if (Buffer.byteLength(body) > MAX_RECORD_BYTES) {
    removeRecord(path);
    return false;
  }
  sweep(dir, now);
  const temp = `${path}.${process.pid}.${now}.tmp`;
  try {
    writeFileSync(temp, body, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } catch {
    removeRecord(temp);
    return false;
  }
  return true;
}

function isShapeOk(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const { v, intents, matched, at, workspace } = value;
  return (
    v === 1 &&
    Array.isArray(intents) &&
    intents.every((intent) => INTENTS.includes(intent)) &&
    matched !== null &&
    typeof matched === "object" &&
    !Array.isArray(matched) &&
    Number.isFinite(at) &&
    typeof workspace === "string"
  );
}

export function readAskedRecord(path) {
  try {
    if (!lstatSync(path).isFile()) return null;
  } catch {
    return null;
  }
  const text = readRegularFile(path, MAX_RECORD_BYTES);
  if (text === null) return null;
  try {
    const value = JSON.parse(text);
    return isShapeOk(value) ? value : null;
  } catch {
    return null;
  }
}

function newestFresh(dir, root, now) {
  let names;
  try {
    names = readdirSync(dir).filter((name) => RECORD_NAME.test(name));
  } catch {
    return null;
  }
  let best = null;
  for (const name of names.slice(0, MAX_SCAN_ENTRIES)) {
    const record = readAskedRecord(join(dir, name));
    if (record === null || record.workspace !== root) continue;
    if (now - record.at > FRESH_MS || record.at > now + FRESH_MS) continue;
    if (best === null || record.at > best.at) best = record;
  }
  return best;
}

export function findAsked({ env, workspace, now = Date.now() }) {
  const dir = askedDirFor(env, { create: false });
  if (dir === null) return null;
  const root = canonicalWorkspace(workspace);
  const sessionId = env.CLAUDE_CODE_SESSION_ID ?? "";
  if (!SESSION_ID.test(sessionId)) return newestFresh(dir, root, now);
  const record = readAskedRecord(
    join(dir, `${recordKey(sessionId, root)}.json`),
  );
  return record !== null && record.workspace === root ? record : null;
}

export function askedVerdict(
  intent,
  { env, workspace, kit, now = Date.now() },
) {
  const off =
    kit?.gates?.ownerAsk?.enabled !== true || env.AGENCY_SKIP_OWNER_ASK === "1";
  if (off) {
    return {
      verdict: "warn",
      intent,
      matched: null,
      detail: "not recorded (gates.ownerAsk is off)",
    };
  }
  const record = findAsked({ env, workspace, now });
  if (record === null) {
    return {
      verdict: "refuse",
      intent,
      matched: null,
      detail: "no record of your latest message",
    };
  }
  if (!record.intents.includes(intent)) {
    return {
      verdict: "refuse",
      intent,
      matched: null,
      detail: `your latest message does not ask for ${intent}`,
    };
  }
  const phrase = stripUnprintable(String(record.matched[intent] ?? "")).slice(
    0,
    MAX_MATCHED_CHARS,
  );
  return {
    verdict: "ok",
    intent,
    matched: phrase,
    detail: `${intent} ("${phrase}")`,
  };
}
