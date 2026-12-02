import { existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { workspaceKitPath } from "./compiler/kit.mjs";
import { isRegisteredWorkspace } from "./workspace-trust.mjs";

export function findGitRoot(dir) {
  let current = dir;
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function realOrNull(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function coreMatches(dir, coreDir) {
  const link = join(dir, ".agents", "core");
  let stat;
  try {
    stat = lstatSync(link);
  } catch {
    return false;
  }
  if (!stat.isSymbolicLink()) return stat.isDirectory();
  return coreDir !== undefined && realOrNull(link) === realOrNull(coreDir);
}

export function isTrustedWorkspace(dir, { coreDir, engineDirs } = {}) {
  if (!existsSync(workspaceKitPath(dir)) || findGitRoot(dir) !== null) {
    return false;
  }
  if (engineDirs === undefined) return true;
  return (
    coreMatches(dir, coreDir) &&
    engineDirs.some((engine) => isRegisteredWorkspace(dir, engine))
  );
}

export function findWorkspaceFrom(starts, options = {}) {
  for (const start of starts) {
    if (!start) continue;
    let dir = resolve(start);
    for (;;) {
      if (isTrustedWorkspace(dir, options)) return dir;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}
