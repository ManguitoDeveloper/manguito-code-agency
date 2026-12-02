import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { snapshotPackage } from "../src/installer/engine.mjs";

export function releaseHash(tag, repo) {
  const temp = mkdtempSync(join(tmpdir(), "mca-release-"));
  try {
    const archive = join(temp, "release.tar");
    const tree = join(temp, "tree");
    execFileSync("git", ["-C", repo, "archive", "-o", archive, tag]);
    mkdirSync(tree);
    execFileSync("tar", ["-xf", archive, "-C", tree]);
    return snapshotPackage(tree);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [tag, repo = "."] = process.argv.slice(2);
  if (!tag) {
    process.stderr.write("usage: release-hash.mjs <tag> [repo]\n");
    process.exit(2);
  }
  const { version, hash } = releaseHash(tag, resolve(repo));
  process.stdout.write(`${version} ${hash}\n`);
}
