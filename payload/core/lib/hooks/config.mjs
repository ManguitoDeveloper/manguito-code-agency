import { existsSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { homedir as osHomedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultKitPath, loadKit } from "../compiler/kit.mjs";
import { inspectWorkspaceFrom } from "../workspace-root.mjs";
import { trustedEngineDirs } from "../workspace-trust.mjs";

const hereCore = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function inspectWorkspace(
  starts,
  { env = process.env, homedir = osHomedir() } = {},
) {
  return inspectWorkspaceFrom(starts, {
    coreDir: hereCore,
    engineDirs: trustedEngineDirs({ env, homedir, coreDir: hereCore }),
  });
}

export function findWorkspace(starts, options) {
  return inspectWorkspace(starts, options).workspace;
}

export function fallbackKit() {
  let defaults;
  try {
    defaults = JSON.parse(readFileSync(defaultKitPath, "utf8"));
  } catch {
    defaults = {};
  }
  const guard = defaults.gates?.guard ?? {};
  return { ...defaults, gates: { guard: { ...guard, enabled: true } } };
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
    engineDirs: trustedEngineDirs({ env, homedir, coreDir }),
    repoDirs: () => childRepos(workspace, kit),
  };
}
