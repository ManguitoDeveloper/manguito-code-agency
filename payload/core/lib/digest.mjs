import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function byName(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export function listTree(root) {
  const found = [];
  const visit = (relativeDir) => {
    const entries = readdirSync(join(root, relativeDir), {
      withFileTypes: true,
    }).sort((a, b) => byName(a.name, b.name));
    for (const entry of entries) {
      const rel = posix.join(relativeDir, entry.name);
      const abs = join(root, rel);
      let stat;
      try {
        stat = statSync(abs);
      } catch {
        continue;
      }
      if (stat.isDirectory()) visit(rel);
      else if (stat.isFile()) found.push({ rel, abs, mode: stat.mode });
    }
  };
  visit("");
  return found;
}

export function treeHash(root) {
  const lines = listTree(root).map(
    (file) => `${file.rel}\0${sha256(readFileSync(file.abs))}\n`,
  );
  return sha256(lines.join(""));
}
