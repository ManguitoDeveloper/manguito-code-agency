import { existsSync, lstatSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isPlainFile, INPUT_KIT } from "./safe-path.mjs";
import { isRegisteredWorkspace } from "./workspace-trust.mjs";
import { CORE_REL, integrityProblem } from "./workspace-integrity.mjs";
import { canonicalPath } from "./canonical-path.mjs";

export function findGitRoot(dir) {
  let current = dir;
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function isPlainDirectory(path) {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

const LISTED_KIT_FOLDERS = [
  ".agents/skills",
  ".claude/skills",
  ".agents/agents",
  ".claude/agents",
];
const FIXED_KIT_FOLDERS = [
  ".agents",
  ".claude",
  ".agents/core",
  ".agents/overlay",
  ".agents/overlay/rules",
  ".agents/overlay/roles",
  ".claude/commands",
  ...LISTED_KIT_FOLDERS,
];

function childFolders(dir, parent) {
  try {
    return readdirSync(join(dir, parent)).map((name) => `${parent}/${name}`);
  } catch {
    return [];
  }
}

export function findKitGit(dir) {
  const folders = [
    ...FIXED_KIT_FOLDERS,
    ...LISTED_KIT_FOLDERS.flatMap((parent) => childFolders(dir, parent)),
  ];
  return (
    folders.find(
      (rel) =>
        isPlainDirectory(join(dir, rel)) &&
        lstatSync(join(dir, rel, ".git"), { throwIfNoEntry: false }) !==
          undefined,
    ) ?? null
  );
}

function realOrNull(path) {
  try {
    return canonicalPath(path);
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

const SILENT = { trusted: false, reason: null };

function lapse(reason) {
  return { trusted: false, reason };
}

export function trustVerdict(dir, { coreDir, engineDirs } = {}) {
  if (!isPlainFile(dir, INPUT_KIT) || findGitRoot(dir) !== null) {
    return SILENT;
  }
  if (engineDirs === undefined) return { trusted: true };
  if (!engineDirs.some((engine) => isRegisteredWorkspace(dir, engine))) {
    return SILENT;
  }
  const nested = findKitGit(dir);
  if (nested !== null) return lapse(`${nested} is its own git repository`);
  if (!coreMatches(dir, coreDir)) {
    return lapse(`${CORE_REL} is not this engine's core`);
  }
  const problem = integrityProblem(dir, { engineDirs });
  return problem === null ? { trusted: true } : lapse(problem);
}

export function inspectWorkspaceFrom(starts, options = {}) {
  let reason = null;
  for (const start of starts) {
    if (!start) continue;
    let dir = resolve(start);
    for (;;) {
      const verdict = trustVerdict(dir, options);
      if (verdict.trusted) return { workspace: dir, reason: null };
      reason = reason ?? verdict.reason;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return { workspace: null, reason };
}

export function findWorkspaceFrom(starts, options = {}) {
  return inspectWorkspaceFrom(starts, options).workspace;
}
