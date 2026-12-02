import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InstallerError } from "./confine.mjs";

const HASH_PATTERN = /^[0-9a-f]{64}$/;

export function filesHash(files) {
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

export function readReleases(packageRoot) {
  const file = join(packageRoot, "payload", "core", "releases.json");
  let list;
  try {
    list = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new InstallerError(
      "RELEASES_INVALID",
      `Cannot read the release list ${file}`,
    );
  }
  const releases = list?.releases;
  const sound =
    list?.schema === 1 &&
    releases !== null &&
    typeof releases === "object" &&
    !Array.isArray(releases) &&
    Object.values(releases).every(
      (hash) => typeof hash === "string" && HASH_PATTERN.test(hash),
    );
  if (!sound) {
    throw new InstallerError(
      "RELEASES_INVALID",
      `The release list ${file} is malformed`,
    );
  }
  return releases;
}
