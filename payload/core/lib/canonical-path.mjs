import { realpathSync } from "node:fs";

export function canonicalPath(
  path,
  {
    platform = process.platform,
    realpath = realpathSync,
    native = realpathSync.native,
  } = {},
) {
  return platform === "win32" ? native(path) : realpath(path);
}
