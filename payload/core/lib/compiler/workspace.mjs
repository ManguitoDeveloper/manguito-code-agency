import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { findWorkspaceFrom } from "../workspace-root.mjs";

export function resolveWorkspace({ workspace, cwd }) {
  if (workspace) {
    const dir = resolve(cwd, workspace);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      throw new Error(`workspace ${dir} is not a directory`);
    }
    return dir;
  }
  const found = findWorkspaceFrom([cwd]);
  if (found === null) {
    throw new Error(
      `no ${join(".agents", "kit.json")} found from ${resolve(cwd)} upward outside any git work tree; pass --workspace <dir>`,
    );
  }
  return found;
}
