import { execFileSync } from "node:child_process";

const MAX_BUFFER = 256 * 1024 * 1024;

export function git(repo, args, options = {}) {
  return execFileSync(
    "git",
    ["-C", repo, "-c", "core.quotepath=false", ...args],
    {
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
      ...options,
    },
  );
}
