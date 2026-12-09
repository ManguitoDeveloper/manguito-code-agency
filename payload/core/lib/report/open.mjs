import { spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, posix, win32 } from "node:path";

const DEFAULT_SYSTEM_ROOT = "C:\\Windows";

export function hasDesktop(platform, env) {
  if (platform === "linux") {
    return Boolean(env.DISPLAY) || Boolean(env.WAYLAND_DISPLAY);
  }
  return platform === "darwin" || platform === "win32";
}

function windowsOpener(env) {
  const root = win32.isAbsolute(env.SystemRoot ?? "")
    ? env.SystemRoot
    : DEFAULT_SYSTEM_ROOT;
  return win32.join(root, "explorer.exe");
}

function linuxOpener(env, exists) {
  for (const dir of (env.PATH ?? "").split(posix.delimiter)) {
    if (!posix.isAbsolute(dir)) continue;
    const candidate = posix.join(dir, "xdg-open");
    if (exists(candidate)) return candidate;
  }
  return null;
}

function resolveOpener(platform, env, exists) {
  if (platform === "darwin") return "/usr/bin/open";
  if (platform === "win32") return windowsOpener(env);
  if (platform === "linux") return linuxOpener(env, exists);
  return undefined;
}

export async function openFile(
  file,
  { platform, env, spawn = nodeSpawn, exists = existsSync },
) {
  if (!hasDesktop(platform, env)) return { opened: false, error: null };
  if (!isAbsolute(file)) throw new Error(`refusing a relative path: ${file}`);
  const program = resolveOpener(platform, env, exists);
  if (program === null) {
    const error = Object.assign(new Error("xdg-open not found on PATH"), {
      code: "ENOENT",
    });
    return { opened: false, error, program: "xdg-open" };
  }
  const child = spawn(program, [file], {
    cwd: dirname(file),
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
