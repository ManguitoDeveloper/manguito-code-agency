import { splitPowerShell, splitRedirects } from "./powershell.mjs";

const DROP = /\bdrop\s+(?:database|schema)\b/i;
const EXTENSION = /\.(?:exe|cmd|bat|ps1|com)$/;
const HOME_FORM =
  /^(?:~|\$home|\$\{home\}|\$env:(?:userprofile|home)|\$\{env:(?:userprofile|home)\})(?=[\\/]|$)/i;
const NULL_SINK = /^\$null$/i;
const BASH_SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const POWERSHELLS = new Set(["powershell", "pwsh"]);
const ALWAYS_ASK = new Set([
  "invoke-expression",
  "iex",
  "invoke-command",
  "icm",
]);
const MAX_DEPTH = 3;
const ALL_PATHS = new Set([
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
  "new-item",
  "ni",
  "mkdir",
  "md",
  "rename-item",
  "rni",
  "ren",
  "move-item",
  "mi",
  "mv",
  "move",
  "remove-item",
  "ri",
  "rm",
  "del",
  "erase",
  "rmdir",
  "rd",
]);
const DESTINATION = new Set([
  "copy-item",
  "cpi",
  "cp",
  "copy",
  "expand-archive",
  "compress-archive",
]);
const REMOVERS = new Set([
  "remove-item",
  "ri",
  "rm",
  "del",
  "erase",
  "rmdir",
  "rd",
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
const PATH_PARAMETERS = [
  "path",
  "literalpath",
  "filepath",
  "destination",
  "destinationpath",
  "outfile",
];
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
const RUNS_TEXT =
  "Guard: Invoke-Expression and Invoke-Command run text the guard cannot read. Confirm it by hand.";
export const ENCODED =
  "Guard: an encoded PowerShell command cannot be read. Confirm it by hand.";
export const ENCODED_FLAG = /^-e(?:c|nc[a-z]*)?$/i;

function flagName(word) {
  if (word.quoted || !/^-[A-Za-z]/.test(word.text)) return null;
  return word.text.slice(1).split(":")[0].toLowerCase();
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

export function createPowerShellChecker(host) {
  const { ctx, result, readOnlyReason } = host;

  function resolvable(word) {
    const text = word.text.replace(HOME_FORM, ctx.homedir);
    if (word.dynamic && /[$@]/.test(text)) return null;
    return text.replace(/[\\/]\.?\*$/, "/*");
  }

  function candidates(words) {
    const found = [];
    let skip = false;
    for (const word of words) {
      const name = flagName(word);
      if (skip) {
        skip = false;
      } else if (name === null) {
        found.push(word);
      } else if (prefixOf(name, PATH_PARAMETERS)) {
        const value = inlineValue(word);
        if (value !== "") {
          found.push({ text: value, quoted: false, dynamic: word.dynamic });
        }
      } else if (prefixOf(name, VALUE_PARAMETERS)) {
        skip = inlineValue(word) === "";
      }
    }
    return found;
  }

  function destinationOf(words, found) {
    const at = words.findIndex((word) => {
      const name = flagName(word);
      return name !== null && prefixOf(name, DESTINATION_PARAMETERS);
    });
    if (at === -1) return found.slice(-1);
    const inline = inlineValue(words[at]);
    if (inline !== "") {
      return [{ text: inline, quoted: false, dynamic: words[at].dynamic }];
    }
    return words[at + 1] === undefined ? [] : [words[at + 1]];
  }

  function recursive(words) {
    return words.some((word) => {
      const name = flagName(word);
      return name !== null && name !== "" && "recurse".startsWith(name);
    });
  }

  function writtenPaths(name, words) {
    const found = candidates(words);
    if (ALL_PATHS.has(name)) return found;
    if (DESTINATION.has(name)) return destinationOf(words, found);
    return [];
  }

  function checkTargets(targets, cwd, known, segment, removal) {
    const unresolved = targets.map(resolvable);
    const needsHelp =
      segment.opens ||
      unresolved.includes(null) ||
      (!known && targets.length > 0);
    if (needsHelp) return result("ask", UNRESOLVED);
    for (const path of unresolved) {
      const reason = readOnlyReason(host.absolute(cwd, path));
      if (reason) return result("block", reason);
      if (removal && host.removalDenied(path, cwd)) {
        return result(
          "block",
          `Guard: recursive delete of ${path} would remove the workspace, a repository root, the home folder or a parent of them.`,
        );
      }
    }
    return null;
  }

  function checkRedirects(targets, cwd, known) {
    const real = targets.filter((word) => !NULL_SINK.test(word.text));
    return checkTargets(real, cwd, known, { opens: false }, false);
  }

  function nested(name, words, cwd, depth) {
    const rest = words.slice(1);
    const at = rest.findIndex((word) => {
      const flag = flagName(word);
      return flag !== null && flag !== "" && "command".startsWith(flag);
    });
    if (
      POWERSHELLS.has(name) &&
      rest.some((word) => !word.quoted && ENCODED_FLAG.test(word.text))
    ) {
      return result("ask", ENCODED);
    }
    if (at === -1 || at + 1 >= rest.length) return null;
    if (depth >= MAX_DEPTH) return result("ask", UNREADABLE);
    const script = joinWords(rest.slice(at + 1));
    if (BASH_SHELLS.has(name)) return host.bash(script, cwd, depth + 1);
    return check(script, cwd, depth + 1);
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
    const redirected = checkRedirects(targets, state.cwd, state.known);
    if (redirected) return redirected;
    if (rest.length === 0) return null;
    const [first, ...args] = rest;
    if (first.dynamic) {
      return segment.lead === null || segment.call
        ? result("ask", DYNAMIC_COMMAND)
        : null;
    }
    const name = programName(first);
    if (ALWAYS_ASK.has(name)) return result("ask", RUNS_TEXT);
    if (POWERSHELLS.has(name) || BASH_SHELLS.has(name)) {
      return nested(name, rest, state.cwd, depth);
    }
    if (name === "git") {
      return host.checkGit(
        rest.map((word) => word.text),
        state.cwd,
      );
    }
    if (MOVE_INTO.has(name) || MOVE_BACK.has(name))
      return move(name, args, state);
    const paths = writtenPaths(name, args);
    if (!ALL_PATHS.has(name) && !DESTINATION.has(name)) return null;
    const removal = REMOVERS.has(name) && recursive(args);
    return checkTargets(paths, state.cwd, state.known, segment, removal);
  }

  function move(name, args, state) {
    if (MOVE_BACK.has(name)) {
      const back = state.stack.pop();
      state.cwd = back ?? state.cwd;
      return null;
    }
    const target = candidates(args)[0];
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
    for (const segment of parsed.segments) {
      host.tick();
      const verdict = checkSegment(segment, state, depth);
      if (verdict) return verdict;
    }
    return null;
  }

  return check;
}
