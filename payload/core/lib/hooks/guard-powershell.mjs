import { readCmd } from "./guard-cmd.mjs";
import { wildcardBase } from "./paths.mjs";
import { SHELLS, commandOperands } from "./shell-flags.mjs";
import { splitPowerShell, splitRedirects } from "./powershell.mjs";

const DROP = /\bdrop\s+(?:database|schema)\b/i;
const EXTENSION = /\.(?:exe|cmd|bat|ps1|com)$/;
const HOME_FORM =
  /^(?:~|\$home|\$\{home\}|\$env:(?:userprofile|home)|\$\{env:(?:userprofile|home)\})(?=[\\/]|$)/i;
const NULL_SINK = /^\$null$/i;
const POWERSHELLS = new Set(["powershell", "pwsh"]);
const PROVIDER_PATH = /::|^[A-Za-z][\w.]+:/;
const STATIC_CALL = /\]::/;
const FILE_FLAG = /^(?:f(?:i(?:l(?:e)?)?)?|commandw[a-z]*|cwa)$/;
const VALUE_FLAG =
  /^(?:ep|executionpolicy|w|wi[a-z]*|if|inp[a-z]*|of|ou[a-z]*|v|ve[a-z]*|wd|wo[a-z]*|config[a-z]*|settings[a-z]*|custompipename)$/;
const MAX_DEPTH = 3;
const RUNS_TEXT =
  "Guard: Invoke-Expression and Invoke-Command run text the guard cannot read. Confirm it by hand.";
const LAUNCHES =
  "Guard: this PowerShell command starts another program the guard cannot read. Confirm it by hand.";
const DRIVES =
  "Guard: New-PSDrive can point a drive letter into a protected folder. Confirm it by hand.";
const ALWAYS_ASK = new Map([
  ["invoke-expression", RUNS_TEXT],
  ["iex", RUNS_TEXT],
  ["invoke-command", RUNS_TEXT],
  ["icm", RUNS_TEXT],
  ["start-process", LAUNCHES],
  ["saps", LAUNCHES],
  ["start", LAUNCHES],
  ["new-psdrive", DRIVES],
  ["ndr", DRIVES],
  ["mount", DRIVES],
]);
const WRITERS = new Set([
  "set-content",
  "sc",
  "add-content",
  "ac",
  "clear-content",
  "clc",
  "out-file",
  "tee-object",
  "tee",
  "export-csv",
  "export-clixml",
  "set-item",
  "si",
]);
const NEW_ITEMS = new Set(["new-item", "ni", "mkdir", "md"]);
const RENAMERS = new Set(["rename-item", "rni", "ren"]);
const MOVERS = new Set(["move-item", "mi", "mv", "move"]);
const REMOVERS = new Set([
  "remove-item",
  "ri",
  "rm",
  "del",
  "erase",
  "rmdir",
  "rd",
]);
const COPIERS = new Set(["copy-item", "cpi", "cp", "copy", "compress-archive"]);
const EXPANDERS = new Set(["expand-archive"]);
const DOWNLOADERS = new Set([
  "invoke-webrequest",
  "iwr",
  "invoke-restmethod",
  "irm",
  "curl",
  "wget",
]);
const MOVE_INTO = new Set([
  "cd",
  "chdir",
  "sl",
  "set-location",
  "pushd",
  "push-location",
]);
const MOVE_BACK = new Set(["popd", "pop-location"]);
const PATH_PARAMETERS = ["path", "literalpath", "filepath"];
const DESTINATION_PARAMETERS = ["destination", "destinationpath"];
const VALUE_PARAMETERS = [
  "value",
  "inputobject",
  "encoding",
  "filter",
  "include",
  "exclude",
  "itemtype",
  "stream",
  "width",
  "depth",
  "delimiter",
  "credential",
  "newname",
];
const UNREADABLE =
  "Guard: this PowerShell command uses syntax the guard cannot read. Confirm it by hand.";
const UNRESOLVED =
  "Guard: this PowerShell command writes to a path the guard cannot resolve (a variable or a subexpression). Confirm it by hand.";
const DYNAMIC_COMMAND =
  "Guard: this PowerShell command runs a command the guard cannot name. Confirm it by hand.";
const PIPED =
  "Guard: this PowerShell command writes or deletes whatever the pipeline hands it, which the guard cannot see. Name the path or confirm it by hand.";
const PROVIDER =
  "Guard: this PowerShell path uses a provider or drive the guard does not know. Confirm it by hand.";
const STATIC =
  "Guard: a .NET static call can write or delete files the guard cannot see. Confirm it by hand.";
export const SCRIPT_FILE =
  "Guard: a PowerShell script file or argument list cannot be read. Confirm it by hand.";
const NO_PATH =
  "Guard: this PowerShell delete names no path the guard can read. Name the path or confirm it by hand.";
const CMD_UNREADABLE =
  "Guard: this cmd.exe command uses syntax the guard cannot read. Confirm it by hand.";
export const ENCODED =
  "Guard: an encoded PowerShell command cannot be read. Confirm it by hand.";
export const ENCODED_FLAG = /^-e(?:c|nc[a-z]*)?$/i;

function flagName(word) {
  if (word.quoted || !/^-[A-Za-z]/.test(word.text)) return null;
  return word.text.slice(1).split(":")[0].toLowerCase();
}

function optionName(word) {
  if (!word.quoted && /^\/[A-Za-z]+$/.test(word.text)) {
    return word.text.slice(1).toLowerCase();
  }
  return flagName(word);
}

function inlineValue(word) {
  const at = word.text.indexOf(":");
  return at === -1 ? "" : word.text.slice(at + 1);
}

function prefixOf(name, candidates, min = 2) {
  return name.length >= min && candidates.some((full) => full.startsWith(name));
}

function programName(word) {
  return word.text
    .replace(/^.*[\\/]/, "")
    .toLowerCase()
    .replace(EXTENSION, "");
}

function plain(text, word) {
  return { text, quoted: false, dynamic: word.dynamic };
}

function takeValue(words, at) {
  const inline = inlineValue(words[at]);
  if (inline !== "") return { word: plain(inline, words[at]), used: 0 };
  const next = words[at + 1];
  return { word: next ?? null, used: next === undefined ? 0 : 1 };
}

function joinPath(base, name) {
  if (base === "" || /[\\/]$/.test(base)) return `${base}${name}`;
  return `${base}/${name}`;
}

function folderOf(text) {
  const at = Math.max(text.lastIndexOf("\\"), text.lastIndexOf("/"));
  return at === -1 ? "" : text.slice(0, at + 1);
}

function joinWords(words) {
  if (words.length === 1) return words[0].text;
  return words
    .map((word) =>
      /\s/.test(word.text) || word.quoted
        ? `'${word.text.replaceAll("'", "''")}'`
        : word.text,
    )
    .join(" ");
}

function readArguments(words, nameFlag = null) {
  const found = { paths: [], destination: null, named: null };
  for (let at = 0; at < words.length; at += 1) {
    const flag = flagName(words[at]);
    if (flag === null) {
      found.paths.push(words[at]);
    } else if (nameFlag !== null && prefixOf(flag, [nameFlag], 1)) {
      const taken = takeValue(words, at);
      found.named = taken.word;
      at += taken.used;
    } else if (prefixOf(flag, DESTINATION_PARAMETERS)) {
      const taken = takeValue(words, at);
      found.destination = taken.word;
      at += taken.used;
    } else if (prefixOf(flag, PATH_PARAMETERS)) {
      const value = inlineValue(words[at]);
      if (value !== "") found.paths.push(plain(value, words[at]));
    } else if (prefixOf(flag, VALUE_PARAMETERS)) {
      if (inlineValue(words[at]) === "") at += 1;
    }
  }
  return found;
}

function outFileOf(words) {
  const at = words.findIndex((word) => {
    const name = flagName(word);
    return name !== null && prefixOf(name, ["outfile"], 4);
  });
  if (at === -1) return [];
  const { word } = takeValue(words, at);
  return word === null ? [] : [word];
}

function isRecursive(words) {
  return words.some((word) => {
    const name = flagName(word);
    return name !== null && name !== "" && "recurse".startsWith(name);
  });
}

function emptySpec() {
  return { writes: [], removes: [], into: [], recursive: false };
}

function specFor(name, args) {
  if (REMOVERS.has(name)) {
    const { paths } = readArguments(args);
    return {
      ...emptySpec(),
      writes: paths,
      removes: paths,
      recursive: isRecursive(args),
    };
  }
  if (MOVERS.has(name)) {
    const { paths, destination } = readArguments(args);
    const split = destination === null && paths.length > 1;
    return {
      ...emptySpec(),
      writes: destination === null ? paths : [...paths, destination],
      removes: split ? paths.slice(0, -1) : paths,
    };
  }
  if (RENAMERS.has(name)) {
    const { paths, named } = readArguments(args, "newname");
    const sources = named === null ? paths.slice(0, 1) : paths;
    const newName = named ?? paths[1] ?? null;
    const renamed =
      newName === null
        ? []
        : sources.map((source) =>
            plain(`${folderOf(source.text)}${newName.text}`, {
              dynamic: source.dynamic || newName.dynamic,
            }),
          );
    return {
      ...emptySpec(),
      writes: [...sources, ...renamed],
      removes: sources,
    };
  }
  if (NEW_ITEMS.has(name)) {
    const { paths, named } = readArguments(args, "name");
    if (named === null) return { ...emptySpec(), writes: paths };
    const bases = paths.length === 0 ? [plain("", named)] : paths;
    const writes = bases.map((base) =>
      plain(joinPath(base.text, named.text), {
        dynamic: base.dynamic || named.dynamic,
      }),
    );
    return { ...emptySpec(), writes };
  }
  if (COPIERS.has(name) || EXPANDERS.has(name)) {
    const { paths, destination } = readArguments(args);
    const fallback =
      EXPANDERS.has(name) && paths.length < 2 ? plain(".", {}) : null;
    const target = destination ?? fallback ?? paths.at(-1) ?? null;
    const writes = target === null ? [] : [target];
    return { ...emptySpec(), writes, into: EXPANDERS.has(name) ? writes : [] };
  }
  if (DOWNLOADERS.has(name)) {
    return { ...emptySpec(), writes: outFileOf(args) };
  }
  if (WRITERS.has(name)) {
    return { ...emptySpec(), writes: readArguments(args).paths };
  }
  return null;
}

export function scriptStart(rest) {
  for (let at = 0; at < rest.length; at += 1) {
    const flag = optionName(rest[at]);
    if (flag === null) return at;
    if (flag !== "" && "command".startsWith(flag)) return at + 1;
    if (FILE_FLAG.test(flag)) return -2;
    if (VALUE_FLAG.test(flag) && inlineValue(rest[at]) === "") at += 1;
  }
  return -1;
}

export function createPowerShellChecker(host) {
  const { ctx, result, readOnlyReason } = host;

  function resolvable(word) {
    const text = word.text.replace(HOME_FORM, ctx.homedir);
    if (word.dynamic && /[$@%!]/.test(text)) return null;
    return text;
  }

  function wildcardAware(text, cwd) {
    const base = wildcardBase(text);
    return { base, abs: host.absolute(cwd, base), wild: base !== text };
  }

  function checkWrite(text, cwd) {
    const { abs, wild } = wildcardAware(text, cwd);
    const reason =
      readOnlyReason(abs) ||
      (wild ? host.kitFolderReason(abs, { ancestors: false }) : null);
    return reason ? result("block", reason) : null;
  }

  function checkRemove(text, cwd, recursive) {
    const { base, abs } = wildcardAware(text, cwd);
    const reason = host.kitFolderReason(abs);
    if (reason) return result("block", reason);
    if (recursive && host.removalDenied(base, cwd)) {
      return result(
        "block",
        `Guard: recursive delete of ${text} would remove the workspace, a repository root, the home folder or a parent of them.`,
      );
    }
    return null;
  }

  function checkInto(text, cwd) {
    const { abs } = wildcardAware(text, cwd);
    const reason =
      readOnlyReason(abs) || host.kitFolderReason(abs, { ancestors: false });
    return reason ? result("block", reason) : null;
  }

  function checkSpec(spec, state, segment) {
    const everything = [...spec.writes, ...spec.removes, ...spec.into];
    const texts = everything.map(resolvable);
    const needsHelp =
      segment.opens ||
      texts.includes(null) ||
      (!state.known && everything.length > 0);
    if (needsHelp) return result("ask", UNRESOLVED);
    const checks = [
      ...spec.writes.map((word) => (cwd) => checkWrite(resolvable(word), cwd)),
      ...spec.removes.map(
        (word) => (cwd) => checkRemove(resolvable(word), cwd, spec.recursive),
      ),
      ...spec.into.map((word) => (cwd) => checkInto(resolvable(word), cwd)),
    ];
    for (const run of checks) {
      const verdict = run(state.cwd);
      if (verdict) return verdict;
    }
    if (texts.some((text) => PROVIDER_PATH.test(text))) {
      return result("ask", PROVIDER);
    }
    return null;
  }

  function checkRedirects(targets, state) {
    const real = targets.filter((word) => !NULL_SINK.test(word.text));
    return checkSpec({ ...emptySpec(), writes: real }, state, { opens: false });
  }

  function legacyOperand(rest) {
    const at = rest.findIndex((word) => {
      const flag = flagName(word);
      return flag !== null && flag !== "" && "command".startsWith(flag);
    });
    return at === -1 ? [] : [at + 1];
  }

  function nestedBash(rest, cwd, depth, shell) {
    const operands = [
      ...new Set([
        ...commandOperands(
          rest.map((word) => word.text),
          shell,
        ),
        ...legacyOperand(rest),
      ]),
    ]
      .filter((at) => at < rest.length)
      .sort((a, b) => a - b);
    if (operands.length === 0) return null;
    if (depth >= MAX_DEPTH) return result("ask", UNREADABLE);
    let asked = null;
    for (const at of operands) {
      const verdict = host.bash(joinWords(rest.slice(at)), cwd, depth + 1);
      if (verdict?.action === "block") return verdict;
      asked ??= verdict;
    }
    return asked;
  }

  function nestedPowerShell(rest, cwd, depth) {
    if (rest.some((word) => !word.quoted && ENCODED_FLAG.test(word.text))) {
      return result("ask", ENCODED);
    }
    const start = scriptStart(rest);
    if (start === -2) return result("ask", SCRIPT_FILE);
    if (start === -1 || start >= rest.length) return null;
    if (depth >= MAX_DEPTH) return result("ask", UNREADABLE);
    return check(joinWords(rest.slice(start)), cwd, depth + 1);
  }

  function nestedCmd(rest, state, segment) {
    const at = rest.findIndex(
      (word) => !word.quoted && /^\/[ck]$/i.test(word.text),
    );
    if (at === -1) return null;
    const specs = readCmd(
      rest
        .slice(at + 1)
        .map((word) => word.text)
        .join(" "),
    );
    if (specs === null) return result("ask", CMD_UNREADABLE);
    for (const spec of specs) {
      const verdict = checkSpec({ ...spec, into: [] }, state, segment);
      if (verdict) return verdict;
    }
    return null;
  }

  function checkSegment(segment, state, depth) {
    let words = segment.words;
    if (
      words[0].text.startsWith("$") &&
      /^[+\-*/]?=$/.test(words[1]?.text ?? "")
    ) {
      words = words.slice(2);
    }
    const { rest, targets } = splitRedirects(words);
    const redirected = checkRedirects(targets, state);
    if (redirected) return redirected;
    if (rest.length === 0) return null;
    if (rest.some((word) => !word.quoted && STATIC_CALL.test(word.text))) {
      return result("ask", STATIC);
    }
    const [first, ...args] = rest;
    if (first.dynamic) {
      return segment.lead === null || segment.call
        ? result("ask", DYNAMIC_COMMAND)
        : null;
    }
    const name = programName(first);
    if (ALWAYS_ASK.has(name)) return result("ask", ALWAYS_ASK.get(name));
    if (SHELLS.has(name)) return nestedBash(args, state.cwd, depth, name);
    if (POWERSHELLS.has(name)) return nestedPowerShell(args, state.cwd, depth);
    if (name === "cmd") return nestedCmd(args, state, segment);
    if (name === "git") {
      return host.checkGit(
        rest.map((word) => word.text),
        state.cwd,
      );
    }
    if (MOVE_INTO.has(name) || MOVE_BACK.has(name))
      return move(name, args, state);
    const spec = specFor(name, args);
    if (spec === null) return null;
    const empty = spec.writes.length + spec.removes.length === 0;
    if (segment.piped && empty && !DOWNLOADERS.has(name)) {
      return result("ask", PIPED);
    }
    if (REMOVERS.has(name) && spec.removes.length === 0) {
      return result("ask", NO_PATH);
    }
    return checkSpec(spec, state, segment);
  }

  function move(name, args, state) {
    if (MOVE_BACK.has(name)) {
      const back = state.stack.pop();
      state.cwd = back ?? state.cwd;
      return null;
    }
    const target = readArguments(args).paths[0];
    if (
      name !== "cd" &&
      name !== "chdir" &&
      name !== "sl" &&
      name !== "set-location"
    ) {
      state.stack.push(state.cwd);
    }
    if (target === undefined) return null;
    const path = resolvable(target);
    if (path === null) state.known = false;
    else state.cwd = host.absolute(state.cwd, path);
    return null;
  }

  function check(command, startCwd, depth = 0) {
    if (DROP.test(command)) {
      return result(
        "block",
        "Guard: DROP DATABASE and DROP SCHEMA are blocked.",
      );
    }
    const parsed = splitPowerShell(command);
    if (!parsed.ok) return result("ask", UNREADABLE);
    host.count(parsed.segments);
    const state = { cwd: startCwd, known: true, stack: [] };
    let asked = null;
    for (const segment of parsed.segments) {
      host.tick();
      const verdict = checkSegment(segment, state, depth);
      if (verdict?.action === "block") return verdict;
      asked ??= verdict;
    }
    return asked;
  }

  return check;
}
