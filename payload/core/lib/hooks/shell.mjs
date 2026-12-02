import { resolve } from "node:path";

const SHELL_ESCAPABLE = /[\s'"$`&;|()<>*?\\]/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

export function splitSegments(command) {
  const segments = [];
  let current = "";
  let quote = null;
  const flush = () => {
    if (current.trim()) segments.push(current.trim());
    current = "";
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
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
    } else if (
      (ch === "&" && command[i + 1] === "&") ||
      (ch === "|" && command[i + 1] === "|")
    ) {
      flush();
      i += 1;
    } else if (ch === "|" && command[i - 1] === ">") {
      current += ch;
    } else if (ch === ";" || ch === "|" || ch === "\n") {
      flush();
    } else {
      current += ch;
    }
  }
  flush();
  return segments;
}

export function tokenize(segment, platform = process.platform) {
  const text = segment.replace(/^\(+/, "").replace(/\)+$/, "").trim();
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

export function stripPrefixes(tokens, cwd) {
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

export function redirectTargets(tokens) {
  const targets = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (/^(?:\d*>[>|]?|&>>?)$/.test(token)) {
      if (i + 1 < tokens.length) targets.push(tokens[i + 1]);
    } else {
      const inline = /^(?:\d*>[>|]?|&>>?)([^&>|].*)$/.exec(token);
      if (inline) targets.push(inline[1]);
    }
  }
  return targets;
}
