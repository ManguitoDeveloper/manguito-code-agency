import { stripUnprintable } from "../printable.mjs";

const HEADER = /^(\w*)(?:\(([^()\r\n]*)\))?(!)?: (.*)$/;
const FOOTER_START = /^(?:BREAKING[ -]CHANGE: |[A-Za-z][A-Za-z0-9-]*(?:: | #))/;
const FOOTER_UNBLANKED =
  /^(?:BREAKING[ -]CHANGE: |[A-Za-z][A-Za-z0-9-]*(?: #))/;
const REFERENCE = /(?:^|[\s(,])#[0-9]+/;
const SCOPE_SEPARATOR = /[/\\,]/;
const URL_LINE = /^(?:[a-z][a-z0-9+.-]*:\/\/)\S+$/i;
const SCISSORS_TAIL = " ------------------------ >8 ------------------------";
const MAX_LISTED = 5;
const MAX_LIST_SHOWN = 12;
const MAX_LINE_SHOWN = 60;
const AI_WORDS = [
  "anthropic",
  "claude",
  "openai",
  "chatgpt",
  "copilot",
  "gemini",
  "cursor",
  "codex",
  "devin",
  "aider",
];
const IGNORE_STARTS = [
  "Merge ",
  "Merged ",
  "Revert ",
  "revert ",
  "fixup! ",
  "squash! ",
  "amend! ",
  "Automatic merge",
];
const NEAR_TYPES = new Map([
  ["feature", "feat"],
  ["bugfix", "fix"],
  ["bug", "fix"],
  ["hotfix", "fix"],
  ["doc", "docs"],
  ["tests", "test"],
  ["chores", "chore"],
]);
const CASE_NAMES = [
  "lower-case",
  "upper-case",
  "camel-case",
  "kebab-case",
  "pascal-case",
  "sentence-case",
  "snake-case",
  "start-case",
];
const LEVELS = new Set([0, 1, 2]);
const WHENS = new Set(["always", "never"]);

export const CLEANUP_MODES = ["verbatim", "whitespace", "strip", "scissors"];

function isLetter(ch) {
  return /\p{L}/u.test(ch);
}

function isUpper(ch) {
  return isLetter(ch) && ch !== ch.toLowerCase();
}

function isLower(ch) {
  return isLetter(ch) && ch !== ch.toUpperCase();
}

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

function dropQuoted(text) {
  let out = "";
  const closed = new Map();
  let at = 0;
  while (at < text.length) {
    const ch = text[at];
    const quote = ch === "`" || ch === '"' || ch === "'";
    if (!quote || closed.get(ch) === false) {
      out += ch;
      at += 1;
      continue;
    }
    const end = text.indexOf(ch, at + 1);
    if (end === -1) {
      closed.set(ch, false);
      out += ch;
      at += 1;
    } else {
      at = end + 1;
    }
  }
  return out;
}

function wordsOf(text) {
  const chars = [...text];
  const words = [];
  let current = "";
  for (let at = 0; at < chars.length; at += 1) {
    const ch = chars[at];
    if (!isLetter(ch) && !isDigit(ch)) {
      if (current !== "") words.push(current);
      current = "";
      continue;
    }
    const prev = chars[at - 1];
    const next = chars[at + 1];
    const boundary =
      current !== "" &&
      ((isUpper(ch) && isLower(prev ?? "")) ||
        (isDigit(ch) !== isDigit(prev ?? "") && prev !== undefined) ||
        (isUpper(ch) &&
          isUpper(prev ?? "") &&
          next !== undefined &&
          isLower(next)));
    if (boundary) {
      words.push(current);
      current = "";
    }
    current += ch;
  }
  if (current !== "") words.push(current);
  return words;
}

function upperFirst(word) {
  const [first = "", ...rest] = [...word];
  return first.toUpperCase() + rest.join("");
}

function converted(input, name) {
  const words = wordsOf(input);
  const lower = words.map((word) => word.toLowerCase());
  const pieces = {
    "lower-case": () => input.toLowerCase(),
    "upper-case": () => input.toUpperCase(),
    "camel-case": () =>
      lower.map((word, at) => (at === 0 ? word : upperFirst(word))).join(""),
    "kebab-case": () => lower.join("-"),
    "pascal-case": () => lower.map(upperFirst).join(""),
    "sentence-case": () => upperFirst(input.toLowerCase()),
    "snake-case": () => lower.join("_"),
    "start-case": () => words.map(upperFirst).join(" "),
  };
  return pieces[name]();
}

export function matchesCase(raw, name) {
  const input = dropQuoted(String(raw ?? ""));
  const transformed = converted(input, name);
  if (transformed === "") return true;
  return transformed === input;
}

function normalizeNewlines(text) {
  return text.split("\r\n").join("\n").split("\r").join("\n");
}

export function trimTrailingNewlines(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === "\n") end -= 1;
  return text.slice(0, end);
}

function squeezeBlank(lines) {
  const out = [];
  for (const line of lines) {
    if (line === "" && out.at(-1) === "") continue;
    out.push(line);
  }
  while (out[0] === "") out.shift();
  while (out.at(-1) === "") out.pop();
  return out;
}

export function cleanupMessage(text, { mode = "whitespace", comment = "#" }) {
  const lines = normalizeNewlines(text).split("\n");
  if (mode === "verbatim") return lines.join("\n");
  let kept = lines;
  if (mode === "scissors") {
    const cut = lines.indexOf(`${comment}${SCISSORS_TAIL}`);
    if (cut !== -1) kept = lines.slice(0, cut);
  }
  if (mode === "strip") {
    kept = lines.filter((line) => !line.startsWith(comment));
  }
  const trimmed = kept.map((line) => line.trimEnd());
  return `${squeezeBlank(trimmed).join("\n")}\n`;
}

function splitScopes(scope) {
  return scope.split(SCOPE_SEPARATOR);
}

export function parseMessage(message) {
  const text = trimTrailingNewlines(normalizeNewlines(message));
  const lines = text.split("\n");
  const header = lines[0] ?? "";
  const match = HEADER.exec(header);
  const type = match === null || match[1] === "" ? null : match[1];
  const scope = match === null || match[2] === undefined ? null : match[2];
  const subject = match === null ? null : match[4];
  const bang = match !== null && match[3] === "!";
  let footerAt = -1;
  for (let at = 2; at < lines.length; at += 1) {
    const blank = lines[at - 1] === "" && FOOTER_START.test(lines[at]);
    if (blank || FOOTER_UNBLANKED.test(lines[at])) {
      footerAt = at;
      break;
    }
  }
  const bodyEnd = footerAt === -1 ? lines.length : footerAt;
  const bodyLines = lines.slice(1, bodyEnd);
  const footerLines = footerAt === -1 ? [] : lines.slice(footerAt);
  const trimLines = (list) => squeezeBlank(list);
  const body = trimLines(bodyLines);
  const footer = trimLines(footerLines);
  return {
    lines,
    header,
    type,
    scope,
    subject,
    bang,
    body: body.length === 0 ? null : body.join("\n"),
    footer: footer.length === 0 ? null : footer.join("\n"),
    footerAt,
    bodyLines: body,
    footerLines: footer,
    hasText: lines.length > 1 && lines.slice(1).some((line) => line !== ""),
  };
}

export function isIgnored(header) {
  if (IGNORE_STARTS.some((start) => header.startsWith(start))) return true;
  const into = header.startsWith("Auto-merged ") && header.includes(" into ");
  return into;
}

function fail(text) {
  return { ok: false, text };
}

const PASS = { ok: true, text: "" };

function present(value) {
  return typeof value === "string" && value.trim() !== "";
}

function emptyRule(field) {
  return (parsed, when) => {
    const empty = !present(parsed[field]);
    if (when === "always" && !empty) return fail(`${field} must be empty`);
    if (when === "never" && empty) return fail(`${field} must not be empty`);
    return PASS;
  };
}

function enumRule(field) {
  return (parsed, when, list) => {
    const value = parsed[field];
    if (!present(value)) return PASS;
    const parts = field === "scope" ? splitScopes(value) : [value];
    const shown = list.slice(0, MAX_LIST_SHOWN).join(", ");
    if (when === "always" && !parts.every((part) => list.includes(part))) {
      return fail(`${field} "${value}" is not one of: ${shown}`);
    }
    if (when === "never" && parts.some((part) => list.includes(part))) {
      return fail(`${field} "${value}" must not be one of: ${shown}`);
    }
    return PASS;
  };
}

function caseRule(field) {
  return (parsed, when, value) => {
    const text = parsed[field];
    if (typeof text !== "string" || text === "") return PASS;
    const names = Array.isArray(value) ? value : [value];
    const parts = field === "scope" ? splitScopes(text) : [text];
    const hit = (part) => names.some((name) => matchesCase(part, name));
    const listed = names.join(" or ");
    if (when === "always" && !parts.every(hit)) {
      return fail(`${field} must be ${listed}`);
    }
    if (when === "never" && parts.some(hit)) {
      return fail(`${field} must not be ${listed}`);
    }
    return PASS;
  };
}

function maxLengthRule(field) {
  return (parsed, when, limit) => {
    const text = parsed[field];
    if (typeof text !== "string") return PASS;
    const within = text.length <= limit;
    if (when === "always" && !within) {
      return fail(
        `${field} is ${text.length} characters; the limit is ${limit}`,
      );
    }
    if (when === "never" && within) {
      return fail(`${field} must be longer than ${limit} characters`);
    }
    return PASS;
  };
}

function minLengthRule(field) {
  return (parsed, when, limit) => {
    const text = parsed[field];
    if (typeof text !== "string") return PASS;
    const enough = text.length >= limit;
    if (when === "always" && !enough) {
      return fail(
        `${field} is ${text.length} characters; it needs at least ${limit}`,
      );
    }
    if (when === "never" && enough) {
      return fail(`${field} must be shorter than ${limit} characters`);
    }
    return PASS;
  };
}

function fullStopRule(field) {
  return (parsed, when, mark) => {
    const text = parsed[field];
    if (typeof text !== "string" || text === "") return PASS;
    const ends = text.endsWith(mark);
    if (when === "always" && !ends) {
      return fail(`${field} must end with "${mark}"`);
    }
    if (when === "never" && ends) {
      return fail(`${field} must not end with "${mark}"`);
    }
    return PASS;
  };
}

function lineLengthRule(field) {
  return (parsed, when, limit) => {
    const lines = field === "body" ? parsed.bodyLines : parsed.footerLines;
    const long = lines.find(
      (line) => line.length > limit && !URL_LINE.test(line.trim()),
    );
    if (when === "always" && long !== undefined) {
      return fail(`${field} has a line over ${limit} characters`);
    }
    return PASS;
  };
}

function leadingBlankRule(field) {
  return (parsed, when) => {
    const block = parsed[field];
    if (block === null) return PASS;
    let before;
    if (field === "body") {
      before = parsed.lines[1];
    } else {
      before = parsed.lines[parsed.footerAt - 1];
    }
    const blank = before === "";
    if (when === "always" && !blank) {
      return fail(`${field} must have a blank line before it`);
    }
    if (when === "never" && blank) {
      return fail(`${field} must not have a blank line before it`);
    }
    return PASS;
  };
}

function trailerLines(parsed) {
  return [...parsed.bodyLines, ...parsed.footerLines];
}

const RULES = {
  "type-enum": { value: "list", check: enumRule("type") },
  "type-case": { value: "case", check: caseRule("type") },
  "type-empty": { value: "none", check: emptyRule("type") },
  "type-max-length": { value: "length", check: maxLengthRule("type") },
  "type-min-length": { value: "length", check: minLengthRule("type") },
  "scope-enum": { value: "list", check: enumRule("scope") },
  "scope-case": { value: "case", check: caseRule("scope") },
  "scope-empty": { value: "none", check: emptyRule("scope") },
  "scope-max-length": { value: "length", check: maxLengthRule("scope") },
  "scope-min-length": { value: "length", check: minLengthRule("scope") },
  "subject-case": { value: "case", check: caseRule("subject") },
  "subject-empty": { value: "none", check: emptyRule("subject") },
  "subject-full-stop": { value: "text", check: fullStopRule("subject") },
  "subject-max-length": { value: "length", check: maxLengthRule("subject") },
  "subject-min-length": { value: "length", check: minLengthRule("subject") },
  "subject-exclamation-mark": {
    value: "none",
    check: (parsed, when) => {
      if (parsed.subject === null) return PASS;
      if (when === "always" && !parsed.bang) {
        return fail('the header needs "!" before ":"');
      }
      if (when === "never" && parsed.bang) {
        return fail('the header must not have "!" before ":"');
      }
      return PASS;
    },
  },
  "header-case": { value: "case", check: caseRule("header") },
  "header-full-stop": { value: "text", check: fullStopRule("header") },
  "header-max-length": { value: "length", check: maxLengthRule("header") },
  "header-min-length": { value: "length", check: minLengthRule("header") },
  "header-trim": {
    value: "none",
    check: (parsed, when) => {
      const trimmed = parsed.header === parsed.header.trim();
      if (when === "always" && !trimmed) {
        return fail("the header has leading or trailing spaces");
      }
      if (when === "never" && trimmed) {
        return fail("the header must have leading or trailing spaces");
      }
      return PASS;
    },
  },
  "body-leading-blank": { value: "none", check: leadingBlankRule("body") },
  "body-empty": { value: "none", check: emptyRule("body") },
  "body-max-length": { value: "length", check: maxLengthRule("body") },
  "body-max-line-length": { value: "length", check: lineLengthRule("body") },
  "body-min-length": { value: "length", check: minLengthRule("body") },
  "body-full-stop": { value: "text", check: fullStopRule("body") },
  "body-case": { value: "case", check: caseRule("body") },
  "footer-leading-blank": { value: "none", check: leadingBlankRule("footer") },
  "footer-empty": { value: "none", check: emptyRule("footer") },
  "footer-max-length": { value: "length", check: maxLengthRule("footer") },
  "footer-max-line-length": {
    value: "length",
    check: lineLengthRule("footer"),
  },
  "footer-min-length": { value: "length", check: minLengthRule("footer") },
  "references-empty": {
    value: "none",
    check: (parsed, when) => {
      const refs = parsed.lines.some((line) => REFERENCE.test(line));
      if (when === "always" && refs) return fail("references are not allowed");
      if (when === "never" && !refs)
        return fail("a reference (#123) is needed");
      return PASS;
    },
  },
  "signed-off-by": {
    value: "text",
    check: (parsed, when, token) => {
      const has = parsed.lines.slice(1).some((line) => line.startsWith(token));
      if (when === "always" && !has) return fail(`"${token}" line is missing`);
      if (when === "never" && has)
        return fail(`"${token}" line is not allowed`);
      return PASS;
    },
  },
  "trailer-exists": {
    value: "text",
    check: (parsed, when, token) => {
      const has = trailerLines(parsed).some((line) => line.startsWith(token));
      if (when === "always" && !has)
        return fail(`trailer "${token}" is missing`);
      if (when === "never" && has)
        return fail(`trailer "${token}" is not allowed`);
      return PASS;
    },
  },
};

export const RULE_NAMES = Object.keys(RULES);

function validValue(kind, value) {
  if (kind === "none") return true;
  if (kind === "length") return Number.isInteger(value) && value >= 0;
  if (kind === "text") return typeof value === "string" && value !== "";
  const list = Array.isArray(value) ? value : [value];
  if (kind === "list") {
    return (
      Array.isArray(value) && value.every((item) => typeof item === "string")
    );
  }
  return list.length > 0 && list.every((name) => CASE_NAMES.includes(name));
}

export function validRule(name, entry) {
  if (!Object.hasOwn(RULES, name) || !Array.isArray(entry)) return false;
  const [level, when = "always", value] = entry;
  if (!LEVELS.has(level)) return false;
  if (level === 0) return true;
  if (!WHENS.has(when)) return false;
  return validValue(RULES[name].value, value);
}

function aiLines(lines) {
  const found = [];
  for (const line of lines) {
    const lower = line.trim().toLowerCase();
    const names = AI_WORDS.some((word) => lower.includes(word));
    const trailer = lower.startsWith("co-authored-by:") && names;
    const generated =
      (lower.includes("generated with") && names) ||
      (lower.includes("\u{1F916}") && lower.includes("generated"));
    if (trailer || generated) found.push(line.trim());
  }
  return found;
}

export function aiAttributionFindings(message) {
  return aiLines(normalizeNewlines(message).split("\n")).map((line) => ({
    rule: "no-ai-attribution",
    level: 2,
    text: "the message credits an AI tool",
    line,
  }));
}

export function evaluateMessage(message, config) {
  const cleaned = trimTrailingNewlines(normalizeNewlines(message));
  const header = cleaned.split("\n")[0] ?? "";
  const findings = [];
  const ignored =
    config.defaultIgnores !== false && isIgnored(header) && header !== "";
  if (!ignored && config.rules !== null) {
    const parsed = parseMessage(cleaned);
    for (const [name, entry] of Object.entries(config.rules)) {
      const [level, when = "always", value] = entry;
      if (level === 0) continue;
      const verdict = RULES[name].check(parsed, when, value);
      if (!verdict.ok) {
        findings.push({ rule: name, level, text: verdict.text });
      }
    }
  }
  if (config.noAi) findings.push(...aiAttributionFindings(cleaned));
  return { header, ignored, findings };
}

function ruleValue(rules, name) {
  const entry = rules?.[name];
  if (!Array.isArray(entry) || entry[0] === 0) return null;
  return { when: entry[1] ?? "always", value: entry[2] };
}

function limitedHeader(header, limit) {
  if (limit === null || header.length <= limit) return header;
  const cut = header.slice(0, limit);
  if (header[limit] === " ") return cut;
  const space = cut.lastIndexOf(" ");
  const colon = header.indexOf(": ");
  if (space > colon + 2) return cut.slice(0, space);
  return cut;
}

export function fixedExample(message, rules) {
  const first = normalizeNewlines(message).split("\n")[0] ?? "";
  const match = HEADER.exec(first.trim());
  const enumRuleEntry = ruleValue(rules, "type-enum");
  const allowed =
    enumRuleEntry !== null && enumRuleEntry.when === "always"
      ? enumRuleEntry.value
      : null;
  let type = match === null || match[1] === "" ? "" : match[1].toLowerCase();
  type = NEAR_TYPES.get(type) ?? type;
  if (allowed !== null && !allowed.includes(type)) {
    type = `<one of: ${allowed.slice(0, MAX_LIST_SHOWN).join(", ")}>`;
  }
  if (type === "") type = "<type>";
  let subject = (match === null ? first : match[4]).trim();
  const stop = ruleValue(rules, "subject-full-stop");
  if (stop !== null && stop.when === "never" && subject.endsWith(stop.value)) {
    subject = subject.slice(0, -stop.value.length).trimEnd();
  }
  if (subject === "") subject = "<subject>";
  let scope = match === null || match[2] === undefined ? "" : match[2];
  const scopeCase = ruleValue(rules, "scope-case");
  if (scopeCase !== null && scopeCase.value === "lower-case") {
    scope = scope.toLowerCase();
  }
  const scopeEmpty = ruleValue(rules, "scope-empty");
  if (scopeEmpty?.when === "never" && scope === "") scope = "<scope>";
  if (scopeEmpty?.when === "always") scope = "";
  const bang = match !== null && match[3] === "!" ? "!" : "";
  const scoped = scope === "" ? "" : `(${scope})`;
  const limit = ruleValue(rules, "header-max-length");
  const max = limit?.when === "always" ? limit.value : null;
  return stripUnprintable(
    limitedHeader(`${type}${scoped}${bang}: ${subject}`, max),
  );
}

function wrapHint(rules, findings) {
  const names = findings.map((finding) => finding.rule);
  const parts = [];
  for (const rule of ["body-max-line-length", "footer-max-line-length"]) {
    const entry = ruleValue(rules, rule);
    if (names.includes(rule) && entry !== null) {
      const area = rule.startsWith("body") ? "Body" : "Footer";
      parts.push(`${area} lines wrapped at ${entry.value}.`);
    }
  }
  const ai = findings.find((finding) => finding.rule === "no-ai-attribution");
  if (ai !== undefined) {
    parts.push(`Remove the line "${ai.line.slice(0, MAX_LINE_SHOWN)}".`);
  }
  return parts;
}

export function describeFindings(message, result, { rules, source }) {
  const shown = result.findings.slice(0, MAX_LISTED);
  const lines = shown.map(
    (finding) =>
      `Commit message: ${finding.rule} — ${stripUnprintable(finding.text)}`,
  );
  const more = result.findings.length - shown.length;
  if (more > 0) lines.push(`and ${more} more`);
  const example = fixedExample(message, rules);
  const hints = wrapHint(rules, result.findings);
  lines.push(
    [`(rules from ${source}) Fixed example: ${example}`, ...hints].join(" "),
  );
  return lines.join("\n");
}
