import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  ENCODED,
  ENCODED_FLAG,
  SCRIPT_FILE,
  createPowerShellChecker,
  scriptStart,
} from "./guard-powershell.mjs";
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
import {
  redirectTargets,
  splitSegments,
  stripPrefixes,
  tokenizeReadings,
} from "./shell.mjs";

const DROP = /\bdrop\s+(?:database|schema)\b/i;
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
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
const MAX_COMMAND_LENGTH = 32768;
const MAX_SEGMENTS = 500;
const MAX_TOKENS = 500;
const MAX_STATES = 8;
const DEADLINE_MS = 1500;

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
            readFileSync(dotGit, "utf8"),
          );
          if (!pointer) return null;
          gitDir = resolve(current, pointer[1].trim());
        }
        const head = /^ref:\s*refs\/heads\/(.+)$/m.exec(
          readFileSync(join(gitDir, "HEAD"), "utf8"),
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

function headBranch(cwd) {
  const run = spawnSync("git", ["-C", cwd, "symbolic-ref", "--short", "HEAD"], {
    encoding: "utf8",
    timeout: 1000,
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
  const name = run.status === 0 ? run.stdout.trim() : "";
  return name === "" ? null : name;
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

export function createShellChecker(
  ctx,
  readOnlyReason,
  kitFolderReason,
  { deadlineMs = DEADLINE_MS, platform = process.platform } = {},
) {
  const config = ctx.config;
  const realNearest = createRealResolver();
  let limits = null;

  function tick() {
    if (Date.now() > limits.deadline) throw new TooComplex();
  }

  function native(token) {
    return normalizeMsysPath(expandHome(token, ctx.homedir), platform);
  }

  function absolute(cwd, token) {
    tick();
    if (token.length > MAX_PATH_CHARS) throw new TooComplex();
    const abs = canonicalPath(resolve(cwd, native(token)), platform);
    if (oversizedPaths([abs])) throw new TooComplex();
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
    const bad = pathArguments(args).find((token) => removalDenied(token, cwd));
    return bad === undefined
      ? null
      : result(
          "block",
          `Guard: recursive delete of ${bad} would remove the workspace, a repository root, the home folder or a parent of them.`,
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
    const head = aliased ? headBranch(cwd) : null;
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
    for (const source of kitFolderSources(name, args)) {
      const reason = kitFolderReason(absolute(cwd, wildcardBase(source)));
      if (reason) return result("block", reason);
    }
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
    for (const path of paths) {
      const reason = readOnlyReason(absolute(cwd, path));
      if (reason) return result("block", reason);
    }
    return null;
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
    if (start === -1 || start >= args.length || depth >= MAX_DEPTH) return null;
    return checkPowerShell(args.slice(start).join(" "), cwd, depth + 1);
  }

  function checkSegment(tokens, cwd, depth) {
    if (tokens.length === 0) return null;
    const name = basename(tokens[0]);
    const args = tokens.slice(1);
    const written = checkWrites(name, args, redirectTargets(tokens), cwd);
    if (written) return written;
    if (name === "rm") return checkRemove(args, cwd);
    if (name === "git") return checkGit(tokens, cwd);
    const nested = checkNestedPowerShell(name, args, cwd, depth);
    if (nested) return nested;
    const script = args[args.indexOf("-c") + 1];
    if (
      SHELLS.has(name) &&
      args.includes("-c") &&
      script &&
      depth < MAX_DEPTH
    ) {
      return check(script, cwd, depth + 1);
    }
    return null;
  }

  function check(command, startCwd, depth = 0) {
    if (DROP.test(command)) {
      return result(
        "block",
        "Guard: DROP DATABASE and DROP SCHEMA are blocked.",
      );
    }
    let states = [{ cwd: startCwd, stack: [] }];
    const segments = splitSegments(command);
    limits.segments += segments.length;
    if (limits.segments > MAX_SEGMENTS) throw new TooComplex();
    for (const segment of segments) {
      tick();
      const opens = /^\(+/.exec(segment)?.[0].length ?? 0;
      const closes = /\)+$/.exec(segment)?.[0].length ?? 0;
      const next = new Map();
      let asked = null;
      for (const state of states) {
        for (const tokens of tokenizeReadings(segment, platform)) {
          const stack = [...state.stack];
          let cwd = state.cwd;
          for (let n = 0; n < opens; n += 1) stack.push(cwd);
          const stripped = stripPrefixes(tokens, cwd);
          limits.tokens += stripped.tokens.length;
          if (limits.tokens > MAX_TOKENS) throw new TooComplex();
          const verdict = checkSegment(stripped.tokens, stripped.cwd, depth);
          if (verdict?.action === "block") return verdict;
          asked ??= verdict;
          if (stripped.tokens[0] === "cd") {
            const target = stripped.tokens
              .slice(1)
              .find((t) => t !== "--" && !t.startsWith("-"));
            if (target) cwd = resolve(cwd, native(target));
          }
          for (let n = 0; n < closes; n += 1) cwd = stack.pop() ?? cwd;
          next.set(`${cwd}\u0000${stack.join("\u0000")}`, { cwd, stack });
        }
      }
      if (asked) return asked;
      if (next.size > MAX_STATES) throw new TooComplex();
      states = [...next.values()];
    }
    return null;
  }

  const checkPowerShell = createPowerShellChecker({
    ctx,
    result,
    readOnlyReason,
    absolute,
    removalDenied,
    kitFolderReason,
    checkGit,
    tick,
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

  return (command, startCwd, dialect = "bash") => {
    limits = { deadline: Date.now() + deadlineMs, segments: 0, tokens: 0 };
    try {
      if (command.length > MAX_COMMAND_LENGTH) throw new TooComplex();
      if (dialect === "powershell") return checkPowerShell(command, startCwd);
      return check(command, startCwd);
    } catch (error) {
      if (error instanceof NeedsConfirm) return result("ask", error.message);
      if (!(error instanceof TooComplex)) throw error;
      return result(
        "ask",
        "Guard: this command is too long or too complex to check safely. Confirm it by hand or split it up.",
      );
    }
  };
}
