import { existsSync } from "node:fs";
import { join } from "node:path";
import { lockState } from "../lock.mjs";
import { entriesNewerThanIndex } from "../memory/index.mjs";
import { LOCK_STALE_MS, memoryPaths } from "../memory/paths.mjs";

export function checkMemory(add, { ws, kit }) {
  if (kit.rules?.memory?.enabled === false) return;
  const paths = memoryPaths(ws);
  if (!existsSync(paths.dir)) {
    add("memory", "warn", ".agents/memory is missing; run mca init");
    return;
  }
  const problems = [];
  if (entriesNewerThanIndex(paths)) {
    problems.push(
      "MEMORY.md is older than its entries; run agency.mjs memory rebuild",
    );
  }
  const lock = lockState(join(paths.dir, ".lock"), { staleMs: LOCK_STALE_MS });
  if (lock === "stale") {
    problems.push(
      "stale .agents/memory/.lock; the next memory write clears it, or delete it",
    );
  }
  if (problems.length === 0) add("memory", "ok", "index fresh, no stale lock");
  else add("memory", "warn", problems.join("; "));
}
