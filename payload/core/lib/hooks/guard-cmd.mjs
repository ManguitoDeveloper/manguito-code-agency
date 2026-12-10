import { redirectTargets } from "./shell.mjs";
import { programName } from "./wrappers.mjs";

const SPLIT = /&&|\|\||[&|\r\n]/;
const REDIRECT_START = /^(?:\d*>|&>)/;
const FLAG = /^\/[A-Za-z?](?::.*)?$/;
const DYNAMIC = /[%!]/;
const GLUE = new Set(["/", ",", ";", "="]);
const SOFT_GLUE = new Set([",", ";", "="]);
const SWITCH_RUNS = "ckr";
const LAUNCHERS = new Set([
  "for",
  "if",
  "call",
  "start",
  "cmd",
  "powershell",
  "pwsh",
  "mshta",
  "wscript",
  "cscript",
  "rundll32",
]);

const WHITESPACE = /\s/;
const LEADING_GLUE = /^[,;=]+/;

function word(text) {
  return { text, quoted: false, dynamic: DYNAMIC.test(text) };
}

function words(texts) {
  return texts.map(word);
}

function folderOf(text) {
  const at = Math.max(text.lastIndexOf("\\"), text.lastIndexOf("/"));
  return at === -1 ? "" : text.slice(0, at + 1);
}

function removal(paths, args) {
  const recursive = args.some((arg) => /^\/s$/i.test(arg));
  return { writes: words(paths), removes: words(paths), recursive };
}

function deleting(paths) {
  return { writes: words(paths), removes: [], recursive: false };
}

function copying(paths) {
  return deleting(paths.slice(-1));
}

function moving(paths) {
  return { ...deleting(paths), removes: words(paths.slice(0, -1)) };
}

function renaming(paths) {
  const [source, name] = paths;
  const target = name === undefined ? [] : [`${folderOf(source)}${name}`];
  return {
    writes: words([source, ...target]),
    removes: words([source]),
    recursive: false,
  };
}

const HANDLERS = {
  rd: removal,
  rmdir: removal,
  del: deleting,
  erase: deleting,
  copy: copying,
  move: moving,
  ren: renaming,
  rename: renaming,
};

function switchRemainder(arg) {
  let at = 0;
  while (arg[at] === "/") {
    while (arg[at] === "/") at += 1;
    const letter = (arg[at] ?? "").toLowerCase();
    at += 1;
    if (letter !== "" && SWITCH_RUNS.includes(letter)) return arg.slice(at);
    while (at < arg.length && arg[at] !== "/") at += 1;
  }
  return null;
}

function quoteWord(text) {
  return WHITESPACE.test(text) ? `"${text}"` : text;
}

export function cmdScripts(args) {
  const scripts = new Set();
  for (let at = 0; at < args.length; at += 1) {
    const glued = switchRemainder(args[at]);
    if (glued === null) continue;
    const after = args.slice(at + 1);
    for (const words of [after, after.map(quoteWord)]) {
      scripts.add([glued, ...words].filter((arg) => arg !== "").join(" "));
    }
  }
  return [...scripts];
}

export function cmdParts(script) {
  return script.split(SPLIT).filter((part) => part.trim() !== "");
}

export function cmdTokens(part) {
  const tokens = [];
  let current = null;
  let at = 0;
  while (at < part.length) {
    const char = part[at];
    if (char === '"') {
      const close = part.indexOf('"', at + 1);
      if (close === -1) {
        if (current !== null) tokens.push(current);
        current = null;
        at += 1;
      } else {
        current = (current ?? "") + part.slice(at + 1, close);
        at = close + 1;
      }
    } else if (WHITESPACE.test(char)) {
      if (current !== null) tokens.push(current);
      current = null;
      at += 1;
    } else {
      current = (current ?? "") + char;
      at += 1;
    }
  }
  if (current !== null) tokens.push(current);
  return tokens;
}

function glueAt(text) {
  for (let at = 0; at < text.length; at += 1) {
    if (GLUE.has(text[at])) return at;
  }
  return -1;
}

function gluedWords(text) {
  const words = [];
  let current = "";
  const flush = () => {
    if (current !== "") words.push(current);
    current = "";
  };
  for (const char of text) {
    if (SOFT_GLUE.has(char)) {
      flush();
    } else if (
      char === "/" &&
      (current === "" || /^\/[A-Za-z?]$/.test(current))
    ) {
      flush();
      current = char;
    } else {
      current += char;
    }
  }
  flush();
  return words;
}

function builtinNamed(name) {
  return Object.hasOwn(HANDLERS, name) || LAUNCHERS.has(name);
}

function readPart(part) {
  if (part.includes("^")) return { unreadable: true, specs: [] };
  const tokens = cmdTokens(part);
  if (tokens.length === 0) return { unreadable: false, specs: [] };
  const specs = [];
  const redirects = redirectTargets(tokens);
  if (redirects.length > 0) {
    specs.push({ writes: words(redirects), removes: [], recursive: false });
  }
  const end = tokens.findIndex((token) => REDIRECT_START.test(token));
  const [lead, ...args] = end === -1 ? tokens : tokens.slice(0, end);
  if (lead === undefined) return { unreadable: false, specs };
  const first = lead.replace(/^@+/, "");
  if (first.startsWith("(") || DYNAMIC.test(first)) {
    return { unreadable: true, specs };
  }
  const cut = glueAt(first);
  const glued = cut !== -1 && builtinNamed(first.slice(0, cut).toLowerCase());
  if (cut !== -1 && !glued && [...first].some((char) => SOFT_GLUE.has(char))) {
    return { unreadable: true, specs };
  }
  const name = glued ? first.slice(0, cut).toLowerCase() : programName(first);
  if (LAUNCHERS.has(name)) return { unreadable: true, specs };
  if (Object.hasOwn(HANDLERS, name)) {
    const head = glued ? first.slice(cut).replace(LEADING_GLUE, "") : "";
    const unsplit = [...(head === "" ? [] : [head]), ...args];
    const split = [
      ...(glued ? gluedWords(first.slice(cut)) : []),
      ...args.flatMap(gluedWords),
    ];
    const seen = new Set();
    for (const given of [unsplit, split]) {
      const key = JSON.stringify(given);
      if (seen.has(key)) continue;
      seen.add(key);
      specs.push(
        HANDLERS[name](
          given.filter((arg) => !FLAG.test(arg)),
          given,
        ),
      );
    }
  }
  return { unreadable: false, specs };
}

export function readCmd(script) {
  const specs = [];
  let unreadable = false;
  for (const part of script.split(SPLIT)) {
    const read = readPart(part);
    unreadable ||= read.unreadable;
    specs.push(...read.specs);
  }
  return { specs, unreadable };
}
