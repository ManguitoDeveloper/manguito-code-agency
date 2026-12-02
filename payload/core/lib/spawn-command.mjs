import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";

const SHIM_EXTENSIONS = new Set([".cmd", ".bat"]);
const REFUSED = /[%!^"&|<>\r\n\0]/;
const NEEDS_QUOTES = /[\s,;=()]/;
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

export class SpawnRefused extends Error {
  constructor(value) {
    super(
      `Refused to pass ${JSON.stringify(value)} through cmd.exe: it holds a character cmd.exe would interpret`,
    );
    this.code = "SPAWN_REFUSED_ARGUMENT";
  }
}

function envValue(env, name) {
  const key = Object.keys(env).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  return key === undefined ? undefined : env[key];
}

function resolveOnWindows(program, { env, exists }) {
  const extensions = (envValue(env, "PATHEXT") ?? DEFAULT_PATHEXT)
    .split(";")
    .filter(Boolean);
  const own = win32.extname(program).toLowerCase();
  const known = extensions.some((entry) => entry.toLowerCase() === own);
  const hasDir = /[\\/]/.test(program);
  const folders = hasDir
    ? [""]
    : (envValue(env, "Path") ?? "")
        .split(";")
        .filter((folder) => win32.isAbsolute(folder));
  const suffixes = known ? [""] : extensions;
  for (const folder of folders) {
    for (const suffix of suffixes) {
      const candidate =
        folder === ""
          ? `${program}${suffix}`
          : win32.join(folder, `${program}${suffix}`);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

function quoteArgument(value) {
  if (REFUSED.test(value)) throw new SpawnRefused(value);
  if (value !== "" && !NEEDS_QUOTES.test(value)) return value;
  return `"${value.replace(/\\+$/, (run) => run + run)}"`;
}

function shimPlan(path, args, env) {
  if (REFUSED.test(path)) throw new SpawnRefused(path);
  const line = [`"${path}"`, ...args.map(quoteArgument)].join(" ");
  return {
    file: envValue(env, "ComSpec") ?? "cmd.exe",
    args: ["/d", "/s", "/c", `"${line}"`],
    options: { windowsHide: true, windowsVerbatimArguments: true },
  };
}

export class NotFound extends Error {
  constructor(program) {
    super(`${program} is not on Path`);
    this.code = "ENOENT";
  }
}

export function planSpawn(
  program,
  args,
  { platform = process.platform, env = process.env, exists = existsSync } = {},
) {
  const plain = { file: program, args, options: { windowsHide: true } };
  if (platform !== "win32") return plain;
  const found = resolveOnWindows(program, { env, exists });
  if (found === null) throw new NotFound(program);
  if (!SHIM_EXTENSIONS.has(posix.extname(found.toLowerCase()))) {
    return { ...plain, file: found };
  }
  return shimPlan(found, args, env);
}

function plan(program, args, options, deps) {
  const {
    file,
    args: fileArgs,
    options: extra,
  } = planSpawn(program, args, {
    env: options.env ?? process.env,
    ...deps,
  });
  return { file, fileArgs, options: { ...options, ...extra } };
}

export function spawnCommand(program, args, options = {}, deps = {}) {
  const { spawn: start = spawn, ...planDeps } = deps;
  const built = plan(program, args, options, planDeps);
  return start(built.file, built.fileArgs, built.options);
}

export function spawnCommandSync(program, args, options = {}, deps = {}) {
  const { spawnSync: start = spawnSync, ...planDeps } = deps;
  const built = plan(program, args, options, planDeps);
  return start(built.file, built.fileArgs, built.options);
}
