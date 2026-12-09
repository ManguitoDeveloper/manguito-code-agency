import { spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, posix, win32 } from "node:path";
import { canonicalPath } from "../canonical-path.mjs";
import { withinWorkspace } from "./paths.mjs";

const DEFAULT_SYSTEM_ROOT = "C:\\Windows";

export function hasDesktop(platform, env) {
  if (platform === "linux") {
    return Boolean(env.DISPLAY) || Boolean(env.WAYLAND_DISPLAY);
  }
  return platform === "darwin" || platform === "win32";
}

const SYSTEM_XDG_OPEN = ["/usr/bin/xdg-open", "/usr/local/bin/xdg-open"];

function windowsRoot(env) {
  if (win32.isAbsolute(env.SystemRoot ?? "")) return env.SystemRoot;
  return DEFAULT_SYSTEM_ROOT;
}

function resolvedFolder(dir, realpath) {
  try {
    return realpath(dir);
  } catch {
    return null;
  }
}

function linuxOpener(env, exists, workspace, realpath) {
  const found = SYSTEM_XDG_OPEN.find((candidate) => exists(candidate));
  if (found !== undefined) return found;
  for (const dir of (env.PATH ?? "").split(posix.delimiter)) {
    if (!posix.isAbsolute(dir)) continue;
    const folder = resolvedFolder(dir, realpath);
    if (folder === null) continue;
    if (withinWorkspace(workspace, folder)) continue;
    const candidate = posix.join(dir, "xdg-open");
    if (exists(candidate)) return candidate;
  }
  return null;
}

function resolveOpener(platform, env, exists, workspace, realpath) {
  if (platform === "darwin") return "/usr/bin/open";
  if (platform === "win32") return win32.join(windowsRoot(env), "explorer.exe");
  if (platform === "linux")
    return linuxOpener(env, exists, workspace, realpath);
  return undefined;
}

function neutralCwd(platform, env) {
  if (platform === "win32") return windowsRoot(env);
  return "/";
}

export async function openFile(
  file,
  {
    platform,
    env,
    workspace,
    spawn = nodeSpawn,
    exists = existsSync,
    realpath = canonicalPath,
  },
) {
  if (!hasDesktop(platform, env)) return { opened: false, error: null };
  if (!isAbsolute(file)) throw new Error(`refusing a relative path: ${file}`);
  const program = resolveOpener(platform, env, exists, workspace, realpath);
  if (program === null) {
    const error = Object.assign(new Error("xdg-open not found on PATH"), {
      code: "ENOENT",
    });
    return { opened: false, error, program: "xdg-open" };
  }
  const child = spawn(program, [file], {
    cwd: neutralCwd(platform, env),
    detached: true,
    stdio: "ignore",
  });
  const error = await new Promise((settle) => {
    child.once("error", settle);
    child.once("spawn", () => settle(null));
  });
  if (error === null) child.unref();
  return { opened: error === null, error, program };
}
