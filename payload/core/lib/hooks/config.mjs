import { existsSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { homedir as osHomedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultKitPath, loadKit, workspaceKitPath } from "../compiler/kit.mjs";
import { realNearest } from "./paths.mjs";

const hereCore = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function findWorkspace(starts) {
  for (const start of starts) {
    if (!start) continue;
    let dir = resolve(start);
    for (;;) {
      if (existsSync(workspaceKitPath(dir))) return dir;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

export function loadKitSafe(workspace) {
  try {
    return loadKit(workspace);
  } catch {
    try {
      return JSON.parse(readFileSync(defaultKitPath, "utf8"));
    } catch {
      return null;
    }
  }
}

export function skipVariable(key) {
  return `AGENCY_SKIP_${key.replace(/([A-Z])/g, "_$1").toUpperCase()}`;
}

function engineOfCore(coreDir) {
  let dir = realNearest(coreDir);
  for (let depth = 0; depth < 5; depth += 1) {
    if (existsSync(join(dir, "engine.json"))) return dir;
    dir = dirname(dir);
  }
  return null;
}

export function engineHomes({ env, kit, workspace, homedir, coreDir }) {
  const homes = [];
  if (env.MCA_ENGINE_HOME) homes.push(resolve(env.MCA_ENGINE_HOME));
  if (kit?.engine?.home) homes.push(resolve(workspace, kit.engine.home));
  const ofCore = engineOfCore(coreDir);
  if (ofCore) homes.push(ofCore);
  const fallback = join(
    homedir,
    "Documents",
    "Projects",
    ".manguito-code-agency",
  );
  if (!env.MCA_ENGINE_HOME && existsSync(fallback)) homes.push(fallback);
  return [...new Set(homes)];
}

export function currentEngineVersion(home) {
  try {
    return basename(readlinkSync(join(home, "current")));
  } catch {
    return null;
  }
}

function childRepos(workspace, kit) {
  const named = Array.isArray(kit?.workspace?.repos) ? kit.workspace.repos : [];
  const found = [];
  try {
    for (const entry of readdirSync(workspace, { withFileTypes: true })) {
      if (
        entry.isDirectory() &&
        existsSync(join(workspace, entry.name, ".git"))
      ) {
        found.push(entry.name);
      }
    }
  } catch {
    return named.map((name) => resolve(workspace, name));
  }
  return [...new Set([...named, ...found])].map((name) =>
    resolve(workspace, name),
  );
}

export function buildContext({ workspace, kit, env, homedir = osHomedir() }) {
  const coreDir = hereCore;
  return {
    workspace,
    kit,
    env,
    homedir,
    coreDir,
    engineDirs: engineHomes({ env, kit, workspace, homedir, coreDir }),
    repoDirs: () => childRepos(workspace, kit),
  };
}
