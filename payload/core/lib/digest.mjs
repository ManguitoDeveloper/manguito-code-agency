import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join, posix } from "node:path";

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function byName(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export function listTree(root) {
  const top = lstatSync(root);
  if (top.isSymbolicLink()) {
    return [{ rel: ".", abs: root, link: readlinkSync(root) }];
  }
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
        stat = lstatSync(abs);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) {
        found.push({ rel, abs, link: readlinkSync(abs) });
      } else if (stat.isDirectory()) visit(rel);
      else if (stat.isFile()) found.push({ rel, abs, mode: stat.mode });
    }
  };
  visit("");
  return found;
}

export function entryDigest(file) {
  return file.link === undefined
    ? sha256(readFileSync(file.abs))
    : `->${file.link}`;
}

export function treeHash(root) {
  const lines = listTree(root).map(
    (file) => `${file.rel}\0${entryDigest(file)}\n`,
  );
  return sha256(lines.join(""));
}
