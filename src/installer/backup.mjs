import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function backupStamp(date) {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
}

export function createBackups({ confinement, manifest, now = Date.now }) {
  let stamp = null;
  return {
    ensure(rel) {
      const known = manifest.get(rel);
      if (known) return known.backup;
      const abs = join(confinement.workspaceRoot, rel);
      let stat;
      try {
        stat = lstatSync(abs);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      if (!stat.isFile()) return null;
      stamp ??= backupStamp(new Date(now()));
      const dest = `.agents/.backup/${stamp}/${rel}`;
      confinement.writeFile(dest, readFileSync(abs), {
        mode: stat.mode & 0o777,
      });
      return dest;
    },
  };
}
