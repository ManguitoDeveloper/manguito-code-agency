import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { cmdScripts } from "./guard-cmd.mjs";
import {
  ENCODED,
  ENCODED_FLAG,
  SCRIPT_FILE,
  createPowerShellChecker,
  scriptStart,
} from "./guard-powershell.mjs";
import {
  FLOOR_SHELLS,
  commandOperands,
  inlineCommands,
  shellName,
} from "./shell-flags.mjs";
import { readRegularFile } from "./regular-file.mjs";
import { programName } from "./wrappers.mjs";
import { normalizeMsysPath } from "./msys-paths.mjs";
import {
  MAX_PATH_CHARS,
  NeedsConfirm,
  canonicalPath,
  createRealResolver,
  isInside,
  oversizedPaths,
  wildcardBase,
} from "./paths.mjs";
import { MAX_COMMAND_LENGTH, extractHeredocs } from "./heredoc.mjs";
import {
  Undecidable,
  redirectTargets,
  splitPlain,
  splitReadings,
  stripReadings,
  tokenizeFloor,
  tokenizeReadings,
  trailingParens,
} from "./shell.mjs";

const DROP = /\bdrop\s+(?:database|schema)\b/i;
const POWERSHELLS = new Set(["powershell", "pwsh"]);
const PATH_WRITERS = new Set([
  "rm",
  "mv",
  "tee",
  "touch",
  "chmod",
  "chown",
  "truncate",
  "unlink",
  "rmdir",
]);
const REMOVE_ONLY = new Set(["rm", "rmdir", "unlink"]);
const DEST_WRITERS = new Set(["cp", "install", "rsync", "ln"]);
const GIT_VALUE_FLAGS = new Set([
  "-c",
  "--namespace",
  "--super-prefix",
  "--config-env",
]);
const INIT_VALUE_FLAGS = new Set([
  "-b",
  "--initial-branch",
  "--template",
  "--separate-git-dir",
  "--shared",
  "--object-format",
  "--ref-format",
]);
const MAX_DEPTH = 3;
const TOO_DEEP =
  "Guard: shells nested this deeply cannot be checked safely. Confirm it by hand.";
const MAX_RAW_COMMAND_LENGTH = 262144;
const MAX_SEGMENTS = 500;
const MAX_TOKENS = 500;
const MAX_STATES = 8;
const DEADLINE_MS = 1500;
const PATH_TOO_LONG =
  "Guard: a path in this command is too long to check safely. Confirm it by hand.";
const FOLDERS_FORKED =
  "Guard: this command moves between folders in more ways than the guard can follow. Confirm it by hand.";
const FLOOR_PHASES = { main: 1, plain: 2 };
const FULL_PHASES = { main: 2.2, plain: 2.4 };

class TooComplex extends Error {}

function expandHome(token, home) {
  return token.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
}

function stripGlobTail(token) {
  const stripped = token.replace(/\/\.?\*$/, "");
  if (stripped !== token) return stripped === "" ? "/" : stripped;
  return /^\.?\*$/.test(token) ? "." : token;
}

function pathArguments(args) {
  const paths = [];
  let afterDashes = false;
  for (const arg of args) {
    if (arg === "--" && !afterDashes) afterDashes = true;
    else if (afterDashes || !arg.startsWith("-")) paths.push(arg);
  }
  return paths;
}

function currentBranch(dir) {
  let current = resolve(dir);
  for (;;) {
    const dotGit = join(current, ".git");
    if (existsSync(dotGit)) {
      try {
        let gitDir = dotGit;
        if (statSync(dotGit).isFile()) {
          const pointer = /^gitdir:\s*(.+)$/m.exec(
            readRegularFile(dotGit) ?? "",
          );
          if (!pointer) return null;
          gitDir = resolve(current, pointer[1].trim());
        }
        const head = /^ref:\s*refs\/heads\/(.+)$/m.exec(
          readRegularFile(join(gitDir, "HEAD")) ?? "",
        );
        return head ? head[1].trim() : null;
      } catch {
        return null;
      }
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function headBranch(cwd, deadline) {
  const run = spawnSync("git", ["-C", cwd, "symbolic-ref", "--short", "HEAD"], {
    encoding: "utf8",
    timeout: Math.max(1, Math.min(1000, deadline - Date.now())),
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
  if (run.error || run.signal) return { settled: false, name: null };
  const name = run.status === 0 ? run.stdout.trim() : "";
  return { settled: true, name: name === "" ? null : name };
}

function branchName(ref) {
  return ref.replace(/^refs\//, "").replace(/^heads\//, "");
}

function pushConfigRefs(setting) {
  const match = /^(remote\.[^=]*\.push|push\.[^=]*)=(.*)$/is.exec(setting);
  if (match === null || match[2] === "") return [];
  return match[1].toLowerCase().startsWith("push.") && !match[2].startsWith("+")
    ? []
    : [match[2]];
}

function result(action, message) {
  return { action, message };
}

function askOnConfirm(run) {
  try {
    return run();
  } catch (error) {
    if (error instanceof NeedsConfirm) return result("ask", error.message);
    throw error;
  }
}

function blocking(reason) {
  return reason ? result("block", reason) : null;
}

function strictest(items, check) {
  let asked = null;
  for (const item of items) {
    const verdict = askOnConfirm(() => check(item));
    if (verdict?.action === "block") return verdict;
    asked ??= verdict;
  }
  return asked;
}

function cdDestinations(stripped, cwd, native, forkRedirected) {
  if (stripped.tokens[0] !== "cd") return [cwd];
  const target = stripped.tokens
    .slice(1)
    .find((token) => token !== "--" && !token.startsWith("-"));
  if (!target) return [cwd];
  const moved = resolve(cwd, native(target));
  if (!stripped.redirected) return [moved];
  return forkRedirected ? [cwd, moved] : [cwd];
}

export function createShellChecker(
  ctx,
  readOnlyReason,
  kitFolderReason,
  { deadlineMs = DEADLINE_MS, platform = process.platform } = {},
) {
  const config = ctx.config;
  const realNearest = createRealResolver();
  let limits = null;
  let plainSplit = false;
  let floor = false;
  let heads = new Map();

  function cachedHead(cwd) {
    if (heads.has(cwd)) return heads.get(cwd);
    const { settled, name } = headBranch(cwd, limits.deadline);
    if (settled) heads.set(cwd, name);
    return name;
  }

  function tick() {
    if (Date.now() > limits.deadline) throw new TooComplex();
  }

  function native(token) {
    return normalizeMsysPath(expandHome(token, ctx.homedir), platform);
  }

  function moveTo(cwd, token) {
    return resolve(cwd, native(token));
  }

  function absolute(cwd, token) {
    tick();
    if (token.length > MAX_PATH_CHARS) throw new NeedsConfirm(PATH_TOO_LONG);
    const abs = canonicalPath(resolve(cwd, native(token)), platform);
    if (oversizedPaths([abs])) throw new NeedsConfirm(PATH_TOO_LONG);
    return abs;
  }

  const protectedBranches = config.protectedBranches ?? ["main", "master"];
  const noGitInit = (config.noGitInit ?? []).map((entry) =>
    realNearest(resolve(ctx.workspace, entry)),
  );

  function protectedDirs() {
    limits.dirs ??= ["/", ctx.homedir, ctx.workspace, ...ctx.repoDirs()].map(
      (dir) => realNearest(dir),
    );
    return limits.dirs;
  }

  function removalDenied(token, cwd) {
    const base = stripGlobTail(expandHome(token, ctx.homedir));
    const target = realNearest(absolute(cwd, base));
    const hit = protectedDirs().find((dir) => isInside(dir, target));
    return hit !== undefined;
  }

  function checkRemove(args, cwd) {
    const recursive = args.some(
      (arg) => /^-[a-zA-Z]*[rR]/.test(arg) || arg === "--recursive",
    );
    if (!recursive) return null;
    return strictest(pathArguments(args), (token) =>
      removalDenied(token, cwd)
        ? result(
            "block",
            `Guard: recursive delete of ${token} would remove the workspace, a repository root, the home folder or a parent of them.`,
          )
        : null,
    );
  }

  function checkPush(args, cwd, configRefs = []) {
    const positional = args.filter((arg) => !arg.startsWith("-"));
    const refs = [...positional.slice(1), ...configRefs];
    const force =
      refs.some((ref) => ref.startsWith("+")) ||
      args.some(
        (arg) =>
          arg === "--force" ||
          arg.startsWith("--force-with-lease") ||
          /^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg),
      );
    const deleting =
      args.some((arg) => arg === "--delete" || arg === "-d") ||
      refs.some((ref) => ref.replace(/^\+/, "").startsWith(":"));
    if (!force && !deleting) return null;
    const wide = args.includes("--all") || args.includes("--mirror");
    const targets = refs.map((ref) =>
      branchName(ref.replace(/^\+/, "").split(":").pop()),
    );
    const aliased = targets.some((name) => name === "HEAD" || name === "@");
    const head = aliased ? cachedHead(cwd) : null;
    if (aliased && head === null) {
      return result(
        "ask",
        "Guard: a force push or delete of HEAD could not be resolved to a branch. Confirm it by hand.",
      );
    }
    const branch = refs.length === 0 ? currentBranch(cwd) : null;
    const hits = [
      ...targets.filter((name) => name !== "HEAD" && name !== "@"),
      head,
      branch,
    ].filter((name) => name && protectedBranches.includes(name));
    if (hits.length === 0 && !wide) return null;
    return result(
      "block",
      `Guard: force push or delete of a protected branch (${protectedBranches.join(", ")}) is blocked.`,
    );
  }

  function initTarget(args, cwd) {
    let afterDashes = false;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (!afterDashes && arg === "--") afterDashes = true;
      else if (!afterDashes && INIT_VALUE_FLAGS.has(arg)) i += 1;
      else if (afterDashes || !arg.startsWith("-"))
        return resolve(cwd, native(arg));
    }
    return cwd;
  }

  function checkGit(tokens, startCwd) {
    let cwd = startCwd;
    let i = 1;
    const configRefs = [];
    while (i < tokens.length) {
      const token = tokens[i];
      if (token === "-c" && i + 1 < tokens.length) {
        configRefs.push(...pushConfigRefs(tokens[i + 1]));
        i += 2;
      } else if (token === "-C" && i + 1 < tokens.length) {
        cwd = resolve(cwd, native(tokens[i + 1]));
        i += 2;
      } else if (
        GIT_VALUE_FLAGS.has(token) ||
        token === "--git-dir" ||
        token === "--work-tree"
      ) {
        i += 2;
      } else if (token.startsWith("-")) {
        i += 1;
      } else {
        break;
      }
    }
    const sub = tokens[i];
    const args = tokens.slice(i + 1);
    if (sub === "push") return checkPush(args, cwd, configRefs);
    if (sub === "reset" && args.includes("--hard")) {
      return result(
        "ask",
        "Guard: git reset --hard discards uncommitted work.",
      );
    }
    if (sub === "clean") {
      const force = args.some(
        (arg) => arg === "--force" || /^-[a-zA-Z]*f/.test(arg),
      );
      const wide = args.some((arg) => /^-[a-zA-Z]*[dx]/.test(arg));
      return force && wide
        ? result("ask", "Guard: git clean -fd removes untracked files.")
        : null;
    }
    if (sub === "init") {
      const target = realNearest(initTarget(args, cwd));
      return noGitInit.includes(target)
        ? result(
            "block",
            "Guard: git init here would turn a protected folder into a repository.",
          )
        : null;
    }
    return null;
  }

  function kitFolderSources(name, args) {
    if (REMOVE_ONLY.has(name)) return pathArguments(args);
    if (name === "mv") return pathArguments(args).slice(0, -1);
    return [];
  }

  function checkWrites(name, args, targets, cwd) {
    const sources = strictest(kitFolderSources(name, args), (source) =>
      blocking(kitFolderReason(absolute(cwd, wildcardBase(source)))),
    );
    if (sources?.action === "block") return sources;
    const paths = [...targets];
    if (PATH_WRITERS.has(name)) paths.push(...pathArguments(args));
    else if (DEST_WRITERS.has(name))
      paths.push(...pathArguments(args).slice(-1));
    else if (
      name === "sed" &&
      args.some(
        (arg) => /^-[a-zA-Z]*i/.test(arg) || arg.startsWith("--in-place"),
      )
    ) {
      paths.push(...pathArguments(args).slice(1));
    }
    const written = strictest(paths, (path) =>
      blocking(readOnlyReason(absolute(cwd, path))),
    );
    return written?.action === "block" ? written : (sources ?? written);
  }

  function checkNestedPowerShell(name, args, cwd, depth) {
    const program = name.toLowerCase().replace(/\.exe$/, "");
    if (!POWERSHELLS.has(program)) return null;
    if (args.some((arg) => ENCODED_FLAG.test(arg))) {
      return result("ask", ENCODED);
    }
    const start = scriptStart(
      args.map((text) => ({ text, quoted: false, dynamic: false })),
    );
    if (start === -2) return result("ask", SCRIPT_FILE);
    if (start === -1 || start >= args.length) return null;
    if (depth >= MAX_DEPTH) return result("ask", TOO_DEEP);
    return checkPowerShell(args.slice(start).join(" "), cwd, depth + 1);
  }

  function shellOf(name, tokens) {
    if (tokens.length === 0) return null;
    if (floor) return FLOOR_SHELLS.has(name) ? name : null;
    return shellName(tokens[0]);
  }

  function runChecks(name, tokens, args, cwd, depth) {
    if (name === "rm") return checkRemove(args, cwd);
    if (name === "git") return checkGit(tokens, cwd);
    const nested = checkNestedPowerShell(name, args, cwd, depth);
    if (nested) return nested;
    const cmdRuns =
      floor || tokens.length === 0 || programName(tokens[0]) !== "cmd"
        ? []
        : cmdScripts(args);
    if (cmdRuns.length > 0) {
      if (depth >= MAX_DEPTH) return result("ask", TOO_DEEP);
      return strictest(cmdRuns, (script) =>
        powershell.checkCmd(
          script,
          { cwd, known: true, stack: [] },
          { opens: false },
          depth,
        ),
      );
    }
    const shell = shellOf(name, tokens);
    if (shell === null) return null;
    const scripts = [
      ...commandOperands(args, shell, { floor }).map((at) => args[at]),
      ...(floor ? [] : inlineCommands(args, shell).map((read) => read.text)),
    ];
    if (scripts.length === 0) return null;
    if (depth >= MAX_DEPTH) return result("ask", TOO_DEEP);
    return strictest(scripts, (script) => check(script, cwd, depth + 1));
  }

  function checkWrapped({ nested, asks, cwd }, depth) {
    let asked = asks.length > 0 ? result("ask", asks[0]) : null;
    for (const line of nested) {
      const verdict =
        depth >= MAX_DEPTH
          ? result("ask", TOO_DEEP)
          : askOnConfirm(() => check(line, cwd, depth + 1));
      if (verdict?.action === "block") return verdict;
      asked ??= verdict;
    }
    return asked;
  }

  function segmentNames(lead) {
    const name = programName(lead);
    const plain = basename(lead);
    return floor && plain !== name ? [name, plain] : [name];
  }

  function checkSegment(stripped, depth) {
    const { tokens, cwd } = stripped;
    const args = tokens.slice(1);
    const targets = [...redirectTargets(tokens), ...stripped.writes];
    let asked = null;
    for (const name of segmentNames(tokens.length === 0 ? "" : tokens[0])) {
      const written = checkWrites(name, args, targets, cwd);
      if (written?.action === "block") return written;
      const ran = askOnConfirm(() => runChecks(name, tokens, args, cwd, depth));
      if (ran?.action === "block") return ran;
      asked ??= written ?? ran;
    }
    const wrapped = checkWrapped(stripped, depth);
    if (wrapped?.action === "block") return wrapped;
    return asked ?? wrapped;
  }

  function check(command, startCwd, depth = 0) {
    if (DROP.test(command)) {
      return result(
        "block",
        "Guard: DROP DATABASE and DROP SCHEMA are blocked.",
      );
    }
    if (plainSplit) {
      return checkSegments(splitPlain(command), startCwd, depth, false);
    }
    if (depth > 0) return checkText(command, startCwd, depth);
    const variants = extractHeredocs(command, tick);
    if (variants === null) throw new TooComplex();
    return strictest(variants, (variant) =>
      checkText(variant, startCwd, depth),
    );
  }

  function checkText(prepared, startCwd, depth) {
    if (depth === 0 && prepared.length > MAX_COMMAND_LENGTH) {
      throw new TooComplex();
    }
    const checkReading = (segments) =>
      checkSegments(segments, startCwd, depth, true);
    let found;
    try {
      found = splitReadings(prepared);
    } catch (error) {
      if (!(error instanceof Undecidable)) throw error;
      const verdict = strictest(error.readings, checkReading);
      if (verdict?.action === "block") return verdict;
      throw new TooComplex();
    }
    return strictest(found, checkReading);
  }

  function checkSegments(segments, startCwd, depth, forkRedirected) {
    let states = [{ cwd: startCwd, stack: [] }];
    let asked = null;
    limits.segments += segments.length;
    if (limits.segments > MAX_SEGMENTS) throw new TooComplex();
    for (const segment of segments) {
      tick();
      const opens = /^\(+/.exec(segment)?.[0].length ?? 0;
      const closes = trailingParens(segment);
      const next = new Map();
      const floorNext = new Map();
      const floorLists = tokenizeFloor(segment, platform);
      const lists = floor ? floorLists : tokenizeReadings(segment, platform);
      const candidates = states.flatMap((state) =>
        lists.flatMap((tokens, at) =>
          stripReadings(tokens, state.cwd, moveTo, { floor }).map(
            (stripped) => ({
              state,
              stripped,
              floorOnly: at < floorLists.length && stripped.floor,
            }),
          ),
        ),
      );
      let widest = 0;
      const verdict = strictest(
        candidates,
        ({ state, stripped, floorOnly }) => {
          const stack = [...state.stack];
          for (let n = 0; n < opens; n += 1) stack.push(state.cwd);
          widest = Math.max(widest, stripped.tokens.length);
          if (limits.tokens + widest > MAX_TOKENS) throw new TooComplex();
          const found = askOnConfirm(() => checkSegment(stripped, depth));
          if (found?.action === "block") return found;
          const destinations = cdDestinations(
            stripped,
            state.cwd,
            native,
            forkRedirected,
          );
          for (const destination of destinations) {
            const frames = [...stack];
            let cwd = destination;
            for (let n = 0; n < closes; n += 1) cwd = frames.pop() ?? cwd;
            const key = `${cwd}\u0000${frames.join("\u0000")}`;
            next.set(key, { cwd, stack: frames });
            if (floorOnly) floorNext.set(key, { cwd, stack: frames });
          }
          return found;
        },
      );
      if (verdict?.action === "block") return verdict;
      asked ??= verdict;
      limits.tokens += widest;
      if (next.size > MAX_STATES) {
        if (floorNext.size > MAX_STATES) throw new TooComplex();
        asked ??= result("ask", FOLDERS_FORKED);
        states = [...floorNext.values()];
      } else {
        states = [...next.values()];
      }
    }
    return asked;
  }

  function checkPlainSplit(command, startCwd, dialect, deadline) {
    limits = { deadline, segments: 0, tokens: 0 };
    plainSplit = true;
    try {
      const verdict =
        dialect === "powershell"
          ? checkPowerShell(command, startCwd)
          : check(command, startCwd);
      return verdict?.action === "block" ? verdict : null;
    } catch {
      return null;
    } finally {
      plainSplit = false;
    }
  }

  const powershell = createPowerShellChecker({
    ctx,
    result,
    readOnlyReason,
    absolute,
    removalDenied,
    kitFolderReason,
    checkGit,
    tick,
    settle: askOnConfirm,
    floor: () => floor,
    bash: check,
    count(segments) {
      limits.segments += segments.length;
      limits.tokens += segments.reduce(
        (total, segment) => total + segment.words.length,
        0,
      );
      if (limits.segments > MAX_SEGMENTS || limits.tokens > MAX_TOKENS) {
        throw new TooComplex();
      }
    },
  });

  const checkPowerShell = powershell.check;

  function judge(command, startCwd, dialect, started, phases) {
    limits = {
      deadline: started + phases.main * deadlineMs,
      segments: 0,
      tokens: 0,
    };
    try {
      if (dialect === "powershell") {
        if (command.length > MAX_COMMAND_LENGTH) throw new TooComplex();
        return checkPowerShell(command, startCwd);
      }
      if (command.length > MAX_RAW_COMMAND_LENGTH) throw new TooComplex();
      return check(command, startCwd);
    } catch (error) {
      if (command.length <= MAX_COMMAND_LENGTH) {
        const plain = checkPlainSplit(
          command,
          startCwd,
          dialect,
          started + phases.plain * deadlineMs,
        );
        if (plain !== null) return plain;
      }
      if (error instanceof NeedsConfirm) return result("ask", error.message);
      const reason =
        error instanceof TooComplex
          ? "too long or too complex to check safely. Confirm it by hand or split it up."
          : "not checkable safely. Confirm it by hand.";
      return result("ask", `Guard: this command is ${reason}`);
    }
  }

  return (command, startCwd, dialect = "bash") => {
    const started = Date.now();
    heads = new Map();
    floor = true;
    let base;
    try {
      base = judge(command, startCwd, dialect, started, FLOOR_PHASES);
    } finally {
      floor = false;
    }
    if (base?.action === "block") return base;
    const full = judge(command, startCwd, dialect, started, FULL_PHASES);
    if (full?.action === "block") return full;
    return full ?? base;
  };
}
