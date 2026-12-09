import { splitSegments, tokenize } from "./shell.mjs";

export const MAX_COMMAND_LENGTH = 32768;
const WORD = "[A-Za-z0-9_.-]+";
const PATH = "[A-Za-z0-9_./~@%+=:,][A-Za-z0-9_./~@%+=:,-]*";
const ARGUMENT = "[A-Za-z0-9_./~@%+=:,-]+";
const DELIMITER = new RegExp(
  `(?:'(${WORD})'|"(${WORD})"|\\\\(${WORD}))(?=[ \\t\\n;&|()<>]|$)`,
  "y",
);
const BARE_DELIMITER =
  /^(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;&|()<>'"\\]+))(?=[ \t;&|()<>]|$)/;
const SAFE_PREFIX = new RegExp(
  `^(?:cd[ \\t]+${PATH}|mkdir[ \\t]+-p[ \\t]+${PATH}|git[ \\t]+add(?:[ \\t]+${ARGUMENT})+)$`,
);
const LINE_UNSAFE = /[$`|(){}]/;
const LINE_CONTINUES = /(?:\\|&&|\|\|)\s*$/;
const COMMENT_LEAD = new Set(["&", ";", "|", "<", ">", " ", "\t"]);
const WRAPPERS = new Set(["sudo", "command", "nohup"]);
const DATA_SINKS = new Set(["cat", "tee"]);

const INELIGIBLE = Symbol("ineligible");
const AMBIGUOUS = Symbol("ambiguous");
const UNTERMINATED = Symbol("unterminated");
const UNCLOSED = -1;
const NO_HEREDOC = -1;
const NOT_FOUND = -1;

function lineEnd(text, from) {
  const newline = text.indexOf("\n", from);
  return newline === NOT_FOUND ? text.length : newline;
}

function skipQuoted(text, at, { multiline }) {
  const quote = text[at];
  for (let j = at + 1; j < text.length; j += 1) {
    const ch = text[j];
    if (ch === "\n" && !multiline) return UNCLOSED;
    if (ch === "\\" && quote === '"') {
      if (text[j + 1] === "\n" && !multiline) return UNCLOSED;
      j += 1;
    } else if (ch === quote) {
      return j + 1;
    }
  }
  return UNCLOSED;
}

function scanLine(text, from, tick) {
  let heredocAt = NO_HEREDOC;
  let at = from;
  while (at < text.length) {
    tick();
    const ch = text[at];
    if (ch === "\n") break;
    if (ch === "\\") {
      if (text[at + 1] === "\n") return INELIGIBLE;
      at += 2;
    } else if (ch === "'" || ch === '"') {
      at = skipQuoted(text, at, { multiline: false });
      if (at === UNCLOSED) return INELIGIBLE;
    } else if (ch === "#" && (at === from || COMMENT_LEAD.has(text[at - 1]))) {
      at = lineEnd(text, at);
    } else if (ch === "<" && text[at + 1] === "<" && text[at + 2] === "<") {
      at += 3;
    } else if (ch === "<" && text[at + 1] === "<") {
      if (heredocAt !== NO_HEREDOC) return INELIGIBLE;
      heredocAt = at;
      at += 2;
    } else {
      at += 1;
    }
  }
  return { end: at, heredocAt };
}

function findTerminator(text, from, word, strip, tick) {
  let at = from;
  while (at <= text.length) {
    tick();
    const end = lineEnd(text, at);
    const line = text.slice(at, end);
    if ((strip ? line.replace(/^\t+/, "") : line) === word) {
      return { start: at, resume: Math.min(end + 1, text.length) };
    }
    if (end === text.length) return null;
    at = end + 1;
  }
  return null;
}

function leadingWords(tokens) {
  let index = 0;
  while (index < tokens.length && WRAPPERS.has(tokens[index])) index += 1;
  return tokens.slice(index);
}

function splitPieces(before) {
  if (/[;&|]/.test(before.replace(/&&/g, ""))) return null;
  const pieces = splitSegments(before);
  if (/&&\s*$/.test(before)) pieces.push("");
  return pieces;
}

function startsSafely(pieces) {
  return pieces.slice(0, -1).every((piece) => SAFE_PREFIX.test(piece));
}

function feedsDataSink(before, after) {
  const pieces = splitPieces(before);
  if (pieces === null || !startsSafely(pieces)) return false;
  const rest = /^\s*[;&]/.test(after) ? "" : (splitSegments(after)[0] ?? "");
  const words = tokenize(`${pieces.at(-1) ?? ""} ${rest}`, "linux");
  return DATA_SINKS.has(leadingWords(words)[0]);
}

function readHeredoc(text, at, tick) {
  const scanned = scanLine(text, at, tick);
  if (scanned === INELIGIBLE || scanned.heredocAt === NO_HEREDOC) {
    return INELIGIBLE;
  }
  const { end, heredocAt } = scanned;
  const line = text.slice(at, end);
  if (LINE_UNSAFE.test(line) || LINE_CONTINUES.test(line)) return INELIGIBLE;
  if (line.split("<<").length !== 2) return INELIGIBLE;
  const strip = text[heredocAt + 2] === "-";
  let from = heredocAt + (strip ? 3 : 2);
  while (text[from] === " " || text[from] === "\t") from += 1;
  DELIMITER.lastIndex = from;
  const match = DELIMITER.exec(text);
  if (!match) return INELIGIBLE;
  const wordEnd = from + match[0].length;
  const before = line.slice(0, heredocAt - at);
  const after = line.slice(wordEnd - at);
  if (!feedsDataSink(before, after)) return INELIGIBLE;
  if (end === text.length) return UNTERMINATED;
  const word = match[1] ?? match[2] ?? match[3];
  const found = findTerminator(text, end + 1, word, strip, tick);
  if (found === null) return UNTERMINATED;
  return {
    edits: [
      [heredocAt, wordEnd, " "],
      [end + 1, found.resume, ""],
    ],
    resume: found.resume,
    clean: !/[;&]/.test(withoutRedirectAmpersands(after)),
  };
}

function withoutRedirectAmpersands(text) {
  let out = "";
  let at = 0;
  let redirectAt = -1;
  while (at < text.length) {
    const ch = text[at];
    if (ch === "\\") {
      out += text.slice(at, at + 2);
      at += 2;
    } else if (ch === "'" || ch === '"') {
      const end = skipQuoted(text, at, { multiline: true });
      if (end === UNCLOSED) return out + text.slice(at);
      out += text.slice(at, end);
      at = end;
    } else if (ch === "&" && redirectAt === at - 1) {
      at += 1;
    } else {
      if (ch === "<" || ch === ">") redirectAt = at;
      out += ch;
      at += 1;
    }
  }
  return out;
}

function applyEdits(text, edits) {
  let out = "";
  let at = 0;
  for (const [from, to, replacement] of edits) {
    out += text.slice(at, from) + replacement;
    at = to;
  }
  return out + text.slice(at);
}

function hasBareParens(text) {
  let at = 0;
  while (at < text.length) {
    const ch = text[at];
    if (ch === "(" || ch === ")") return true;
    if (ch === "\\") {
      at += 2;
    } else if (ch === "'" || ch === '"') {
      at = skipQuoted(text, at, { multiline: true });
      if (at === UNCLOSED) return true;
    } else {
      at += 1;
    }
  }
  return false;
}

function lineIsSelfContained(line) {
  let backticks = 0;
  let at = 0;
  while (at < line.length) {
    const ch = line[at];
    if (ch === "\\") {
      if (at + 1 >= line.length) return false;
      at += 2;
    } else if (ch === "'" || ch === '"') {
      const end = skipQuoted(line, at, { multiline: false });
      if (end === UNCLOSED) return false;
      if (ch === '"') backticks += line.slice(at, end).split("`").length - 1;
      at = end;
    } else {
      if (ch === "`") backticks += 1;
      at += 1;
    }
  }
  return backticks % 2 === 0;
}

function findOperators(line) {
  const found = [];
  let at = 0;
  while (at < line.length) {
    const ch = line[at];
    if (ch === "\\") {
      at += 2;
    } else if (ch === "'" || ch === '"') {
      at = skipQuoted(line, at, { multiline: false });
      if (at === UNCLOSED) {
        return { offsets: found, unclosed: found.length > 0 };
      }
    } else if (ch === "<" && line[at + 1] === "<" && line[at + 2] === "<") {
      at += 3;
    } else if (ch === "<" && line[at + 1] === "<") {
      found.push(at + 2);
      at += 2;
    } else {
      at += 1;
    }
  }
  return { offsets: found, unclosed: false };
}

function parseOperator(line) {
  const { offsets, unclosed } = findOperators(line);
  if (unclosed || offsets.length > 1) return AMBIGUOUS;
  if (offsets.length === 0) return null;
  const match = BARE_DELIMITER.exec(line.slice(offsets[0]));
  if (!match) return null;
  return {
    head: line,
    strip: match[1] === "-",
    word: match[2] ?? match[3] ?? match[4],
  };
}

function addLine(index, key, at) {
  const found = index.get(key);
  if (found === undefined) index.set(key, [at]);
  else found.push(at);
}

function indexLines(lines) {
  const raw = new Map();
  const stripped = new Map();
  lines.forEach((line, at) => {
    addLine(raw, line, at);
    addLine(stripped, line.replace(/^\t+/, ""), at);
  });
  return { raw, stripped };
}

function firstAtOrAfter(found, from) {
  let low = 0;
  let high = found.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (found[mid] < from) low = mid + 1;
    else high = mid;
  }
  return low < found.length ? found[low] : NOT_FOUND;
}

function bodiesAreSelfContained(text, tick) {
  const lines = text.split("\n");
  const index = indexLines(lines);
  let at = 0;
  while (at < lines.length) {
    tick();
    const operator = parseOperator(lines[at]);
    if (operator === AMBIGUOUS) return false;
    at += 1;
    if (operator === null) continue;
    const byWord = operator.strip ? index.stripped : index.raw;
    const end = firstAtOrAfter(byWord.get(operator.word) ?? [], at);
    if (end === NOT_FOUND) continue;
    if (!lineIsSelfContained(operator.head)) return false;
    if (!lines.slice(at, end + 1).every(lineIsSelfContained)) return false;
    at = end + 1;
  }
  return true;
}

function isBlank(text, at) {
  return text.slice(at, lineEnd(text, at)).trim() === "";
}

export function extractHeredocs(text, tick = () => {}) {
  if (!text.includes("<<") || text.includes("\r")) return [text];
  const edits = [];
  let at = 0;
  while (at < text.length) {
    tick();
    if (isBlank(text, at)) {
      at = lineEnd(text, at) + 1;
      continue;
    }
    const read = readHeredoc(text, at, tick);
    if (read === UNTERMINATED) return null;
    if (read === INELIGIBLE) break;
    edits.push(...read.edits);
    if (!read.clean) break;
    at = read.resume;
  }
  if (edits.length === 0) {
    if (text.length > MAX_COMMAND_LENGTH) return null;
    return bodiesAreSelfContained(text, tick) ? [text] : null;
  }
  const prepared = applyEdits(text, edits);
  if (!prepared.split("\n").every(lineIsSelfContained)) return null;
  return hasBareParens(prepared) ? [prepared, text] : [prepared];
}
