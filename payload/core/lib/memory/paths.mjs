import { join } from "node:path";

export const LOCK_STALE_MS = 10_000;
export const LOCK_TIMEOUT_MS = 30_000;

export function memoryPaths(workspace) {
  const dir = join(workspace, ".agents", "memory");
  return {
    dir,
    entries: join(dir, "entries"),
    index: join(dir, "MEMORY.md"),
    journal: join(dir, "journal.jsonl"),
  };
}

export function entryFile(paths, slug) {
  return join(paths.entries, `${slug}.md`);
}
