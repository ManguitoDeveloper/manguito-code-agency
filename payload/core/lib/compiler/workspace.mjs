import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { workspaceKitPath } from "./kit.mjs";

export function resolveWorkspace({ workspace, cwd }) {
  if (workspace) {
    const dir = resolve(cwd, workspace);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      throw new Error(`workspace ${dir} is not a directory`);
    }
    return dir;
  }
  let dir = resolve(cwd);
  for (;;) {
    if (existsSync(workspaceKitPath(dir))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `no ${join(".agents", "kit.json")} found from ${resolve(cwd)} upward; pass --workspace <dir>`,
      );
    }
    dir = parent;
  }
}
