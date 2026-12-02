import { redirectTargets } from "./shell.mjs";

const SPLIT = /&&|\|\||[&|\r\n]/;
const REDIRECT_START = /^(?:\d*>|&>)/;
const FLAG = /^\/[A-Za-z?](?::.*)?$/;
const DYNAMIC = /[%!]/;
const EXTENSION = /\.(?:exe|com|cmd|bat)$/i;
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

function partTokens(part) {
  return (part.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []).map((token) =>
    token.replaceAll('"', ""),
  );
}

export function readCmd(script) {
  if (script.includes("^")) return null;
  const specs = [];
  for (const part of script.split(SPLIT)) {
    const tokens = partTokens(part);
    if (tokens.length === 0) continue;
    const redirects = redirectTargets(tokens);
    if (redirects.length > 0) {
      specs.push({
        writes: words(redirects),
        removes: [],
        recursive: false,
      });
    }
    const end = tokens.findIndex((token) => REDIRECT_START.test(token));
    const [first, ...args] = end === -1 ? tokens : tokens.slice(0, end);
    if (first === undefined) continue;
    if (DYNAMIC.test(first)) return null;
    const name = first
      .replace(/^.*[\\/]/, "")
      .replace(EXTENSION, "")
      .toLowerCase();
    if (LAUNCHERS.has(name)) return null;
    if (!Object.hasOwn(HANDLERS, name)) continue;
    specs.push(
      HANDLERS[name](
        args.filter((arg) => !FLAG.test(arg)),
        args,
      ),
    );
  }
  return specs;
}
