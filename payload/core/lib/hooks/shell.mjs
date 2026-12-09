import { resolve } from "node:path";

const SHELL_ESCAPABLE = /[\s'"$`&;|()<>*?\\]/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const FD_PREFIX = String.raw`(?:\d*|\{[A-Za-z_][A-Za-z0-9_]*\})`;
const REDIRECT_OPERATOR = new RegExp(
  `^${FD_PREFIX}(?:>&|<&|>>|>\\||>|<>|<<<|<)`,
);
const WRITE_OPERATOR = new RegExp(`^(?:${FD_PREFIX}(?:>&|>>|>\\||>|<>)|&>>?)`);
const DESCRIPTOR_WORD = /^(?:\d+-?|-)$/;
const CLOSER_BY_OPENER = { "{": "}", "(": ")", "[": "]" };
const SEPARATORS = new Set(["&", ";", "|", "\n"]);

export class Undecidable extends Error {
  constructor(readings = []) {
    super("undecidable");
    this.readings = readings;
  }
}

function openerAt(command, at) {
  const ch = command[at];
  const next = command[at + 1];
  if (ch === "$" && (next === "{" || next === "(" || next === "[")) {
    return { text: ch + next, closer: CLOSER_BY_OPENER[next] };
  }
  if ((ch === "<" || ch === ">") && next === "(") {
    return { text: ch + next, closer: ")" };
  }
  return null;
}

function trackFrame(frames, ch) {
  const top = frames.at(-1);
  if (ch === top) frames.pop();
  else if (ch === "(" && top === ")") frames.push(")");
}

function toggleBacktick(frames) {
  if (frames.at(-1) === "`") frames.pop();
  else frames.push("`");
}

function endsCaseClause(command, at) {
  return command[at] === ";" && /^[;&|]/.test(command[at + 1] ?? "");
}

function scanSegments(command, { splitAmpersand, splitCombined, nested }) {
  const segments = [];
  const frames = [];
  let current = "";
  let quote = null;
  let redirectAt = -1;
  let sawFrame = false;
  const flush = () => {
    if (current.trim()) segments.push(current.trim());
    current = "";
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const afterRedirect = redirectAt === i - 1;
    const afterWrite = afterRedirect && command[i - 1] === ">";
    if (quote === null && (ch === "<" || ch === ">")) redirectAt = i;
    const opener = quote === null && nested ? openerAt(command, i) : null;
    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
    } else if (quote === '"') {
      current += ch;
      if (ch === "\\" && i + 1 < command.length) {
        i += 1;
        current += command[i];
      } else if (ch === '"') {
        quote = null;
      }
    } else if (ch === "\\" && i + 1 < command.length) {
      current += ch + command[i + 1];
      i += 1;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (opener !== null) {
      sawFrame = true;
      frames.push(opener.closer);
      current += opener.text;
      i += 1;
    } else if (ch === "`" && nested) {
      sawFrame = true;
      toggleBacktick(frames);
      current += ch;
    } else if (nested && sawFrame && endsCaseClause(command, i)) {
      throw new Undecidable();
    } else if (frames.length > 0) {
      trackFrame(frames, ch);
      current += ch;
    } else if (
      (ch === "&" && command[i + 1] === "&") ||
      (ch === "|" && command[i + 1] === "|")
    ) {
      flush();
      i += 1;
    } else if (ch === "|" && afterWrite) {
      current += ch;
    } else if (
      ch === "|" &&
      command[i + 1] === "&" &&
      (splitAmpersand || nested || command[i + 2] !== "&")
    ) {
      flush();
      i += 1;
    } else if (ch === "&" && afterRedirect) {
      current += ch;
    } else if (ch === "&" && !splitAmpersand) {
      current += ch;
    } else if (ch === "&" && command[i + 1] === ">" && !splitCombined) {
      current += ch;
    } else if (SEPARATORS.has(ch)) {
      flush();
    } else {
      current += ch;
    }
  }
  if (frames.length > 0) throw new Undecidable();
  flush();
  return segments;
}

const AMPERSAND_READINGS = [
  { splitAmpersand: false, splitCombined: false },
  { splitAmpersand: true, splitCombined: false },
  { splitAmpersand: true, splitCombined: true },
];
const PLAIN_READINGS = AMPERSAND_READINGS.map((reading) => ({
  ...reading,
  nested: false,
}));
const NESTED_READINGS = AMPERSAND_READINGS.map((reading) => ({
  ...reading,
  nested: true,
}));
const PIECES_READING = PLAIN_READINGS[1];

export function splitSegments(command) {
  return scanSegments(command, PIECES_READING);
}

export function splitPlain(command) {
  return scanSegments(command, PLAIN_READINGS[0]);
}

function unique(lists) {
  const byKey = new Map();
  for (const segments of lists) byKey.set(JSON.stringify(segments), segments);
  return [...byKey.values()];
}

export function splitReadings(command) {
  const plain = PLAIN_READINGS.map((reading) => scanSegments(command, reading));
  try {
    const nested = NESTED_READINGS.map((reading) =>
      scanSegments(command, reading),
    );
    return unique([...plain, ...nested]);
  } catch (error) {
    if (error instanceof Undecidable) throw new Undecidable(unique(plain));
    throw error;
  }
}

export function trailingParens(text) {
  let count = 0;
  while (text[text.length - 1 - count] === ")") count += 1;
  return count;
}

export function tokenize(segment, platform = process.platform) {
  const opened = segment.replace(/^\(+/, "");
  const text = opened.slice(0, opened.length - trailingParens(opened)).trim();
  const tokens = [];
  let current = "";
  let inToken = false;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
    } else if (quote === '"') {
      if (ch === "\\" && i + 1 < text.length) {
        const next = text[i + 1];
        if (['"', "\\", "$", "`"].includes(next)) {
          current += next;
          i += 1;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
    } else if (/\s/.test(ch)) {
      if (inToken) tokens.push(current);
      current = "";
      inToken = false;
    } else if (ch === "\\" && i + 1 < text.length) {
      inToken = true;
      if (platform === "win32" && !SHELL_ESCAPABLE.test(text[i + 1])) {
        current += ch;
      } else {
        current += text[i + 1];
        i += 1;
      }
    } else if (ch === "'" || ch === '"') {
      inToken = true;
      quote = ch;
    } else {
      inToken = true;
      current += ch;
    }
  }
  if (inToken) tokens.push(current);
  return tokens;
}

export function tokenizeReadings(segment, platform = process.platform) {
  const literal = tokenize(segment, platform);
  if (platform !== "win32") return [literal];
  const bash = tokenize(segment, "linux");
  const same =
    literal.length === bash.length &&
    literal.every((token, at) => token === bash[at]);
  return same ? [literal] : [literal, bash];
}

function moveLeadingRedirects(tokens) {
  let index = 0;
  while (index < tokens.length) {
    const operator = REDIRECT_OPERATOR.exec(tokens[index]);
    if (operator === null) break;
    index += operator[0].length === tokens[index].length ? 2 : 1;
  }
  const end = Math.min(index, tokens.length);
  return {
    tokens: [...tokens.slice(end), ...tokens.slice(0, end)],
    moved: end > 0,
  };
}

function stripOnce(tokens, cwd) {
  let index = 0;
  let nextCwd = cwd;
  while (index < tokens.length) {
    const token = tokens[index];
    if (ASSIGNMENT.test(token)) {
      index += 1;
    } else if (["command", "sudo", "nohup", "time", "exec"].includes(token)) {
      index += 1;
    } else if (token === "env") {
      index += 1;
      while (
        index < tokens.length &&
        (tokens[index].startsWith("-") || ASSIGNMENT.test(tokens[index]))
      ) {
        const flag = tokens[index];
        if (
          (flag === "-C" || flag === "--chdir") &&
          index + 1 < tokens.length
        ) {
          nextCwd = resolve(nextCwd, tokens[index + 1]);
          index += 2;
        } else if (flag.startsWith("--chdir=")) {
          nextCwd = resolve(nextCwd, flag.slice("--chdir=".length));
          index += 1;
        } else if (flag === "-u") {
          index += 2;
        } else {
          index += 1;
        }
      }
    } else {
      break;
    }
  }
  return { tokens: tokens.slice(index), cwd: nextCwd };
}

export function stripPrefixes(tokens, cwd) {
  const first = moveLeadingRedirects(tokens);
  let current = { tokens: first.tokens, cwd, redirected: first.moved };
  for (;;) {
    const stripped = stripOnce(current.tokens, current.cwd);
    if (stripped.tokens.length === current.tokens.length) return current;
    const moved = moveLeadingRedirects(stripped.tokens);
    current = {
      tokens: moved.tokens,
      cwd: stripped.cwd,
      redirected: current.redirected || moved.moved,
    };
  }
}

export function redirectTargets(tokens) {
  const targets = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const operator = WRITE_OPERATOR.exec(token);
    if (operator !== null) {
      const inline = token.slice(operator[0].length);
      const word = inline === "" ? tokens[i + 1] : inline;
      const duplicate = operator[0].endsWith("&");
      const descriptor = word === undefined || DESCRIPTOR_WORD.test(word);
      if (word !== undefined && !(duplicate && descriptor)) {
        if (!/^[&>|]/.test(inline)) targets.push(word);
      }
    }
  }
  return targets;
}
