import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isInside, realNearest } from "./paths.mjs";
import {
  redirectTargets,
  splitSegments,
  stripPrefixes,
  tokenize,
} from "./shell.mjs";

const DROP = /\bdrop\s+(?:database|schema)\b/i;
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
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

function result(action, message) {
  return { action, message };
}

export function createShellChecker(ctx, readOnlyReason) {
  const config = ctx.config;
  const protectedBranches = config.protectedBranches ?? ["main", "master"];
  const noGitInit = (config.noGitInit ?? []).map((entry) =>
    realNearest(resolve(ctx.workspace, entry)),
  );

  function protectedDirs() {
    const dirs = ["/", ctx.homedir, ctx.workspace, ...ctx.repoDirs()].map(
      realNearest,
    );
    return dirs;
  }

  function removalDenied(token, cwd) {
    const base = stripGlobTail(expandHome(token, ctx.homedir));
    const target = realNearest(resolve(cwd, base));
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

  function checkPush(args, cwd) {
    const positional = args.filter((arg) => !arg.startsWith("-"));
    const refs = positional.slice(1);
    const force =
      refs.some((ref) => ref.startsWith("+")) ||
      args.some(
        (arg) =>
          arg === "--force" ||
          arg.startsWith("--force-with-lease") ||
          /^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg),
      );
    if (!force) return null;
    const wide = args.includes("--all") || args.includes("--mirror");
    const targets = refs.map((ref) => ref.replace(/^\+/, "").split(":").pop());
    const branch = refs.length === 0 ? currentBranch(cwd) : null;
    const hits = [...targets, branch].filter(
      (name) => name && protectedBranches.includes(name),
    );
    if (hits.length === 0 && !wide) return null;
    return result(
      "block",
      `Guard: force push to a protected branch (${protectedBranches.join(", ")}) is blocked.`,
    );
  }

  function initTarget(args, cwd) {
    let afterDashes = false;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (!afterDashes && arg === "--") afterDashes = true;
      else if (!afterDashes && INIT_VALUE_FLAGS.has(arg)) i += 1;
      else if (afterDashes || !arg.startsWith("-")) return resolve(cwd, arg);
    }
    return cwd;
  }

  function checkGit(tokens, startCwd) {
    let cwd = startCwd;
    let i = 1;
    while (i < tokens.length) {
      const token = tokens[i];
      if (token === "-C" && i + 1 < tokens.length) {
        cwd = resolve(cwd, tokens[i + 1]);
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
    if (sub === "push") return checkPush(args, cwd);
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

  function checkWrites(name, args, targets, cwd) {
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
      const reason = readOnlyReason(
        resolve(cwd, expandHome(path, ctx.homedir)),
      );
      if (reason) return result("block", reason);
    }
    return null;
  }

  function checkSegment(tokens, cwd, depth) {
    if (tokens.length === 0) return null;
    const name = basename(tokens[0]);
    const args = tokens.slice(1);
    const written = checkWrites(name, args, redirectTargets(tokens), cwd);
    if (written) return written;
    if (name === "rm") return checkRemove(args, cwd);
    if (name === "git") return checkGit(tokens, cwd);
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
    let cwd = startCwd;
    const stack = [];
    for (const segment of splitSegments(command)) {
      const opens = /^\(+/.exec(segment)?.[0].length ?? 0;
      const closes = /\)+$/.exec(segment)?.[0].length ?? 0;
      for (let n = 0; n < opens; n += 1) stack.push(cwd);
      const stripped = stripPrefixes(tokenize(segment), cwd);
      const verdict = checkSegment(stripped.tokens, stripped.cwd, depth);
      if (verdict) return verdict;
      if (stripped.tokens[0] === "cd") {
        const target = stripped.tokens
          .slice(1)
          .find((t) => t !== "--" && !t.startsWith("-"));
        if (target) cwd = resolve(cwd, expandHome(target, ctx.homedir));
      }
      for (let n = 0; n < closes; n += 1) cwd = stack.pop() ?? cwd;
    }
    return null;
  }

  return check;
}
