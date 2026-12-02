import { existsSync, lstatSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { findGitRoot, findWorkspaceFrom } from "../workspace-root.mjs";
import { INPUT_KIT } from "../safe-path.mjs";

function findKitMarkerFrom(start) {
  let dir = resolve(start);
  for (;;) {
    const marker = lstatSync(join(dir, INPUT_KIT), { throwIfNoEntry: false });
    if (marker?.isSymbolicLink() === true && findGitRoot(dir) === null) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function resolveWorkspace({ workspace, cwd }) {
  if (workspace) {
    const dir = resolve(cwd, workspace);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      throw new Error(`workspace ${dir} is not a directory`);
    }
    return dir;
  }
  const found = findWorkspaceFrom([cwd]) ?? findKitMarkerFrom(cwd);
  if (found === null) {
    throw new Error(
      `no ${join(".agents", "kit.json")} found from ${resolve(cwd)} upward outside any git work tree; pass --workspace <dir>`,
    );
  }
  return found;
}
