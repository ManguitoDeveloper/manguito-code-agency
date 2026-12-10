import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";

export const CONSENT_REL = ".agents/state/impeccable-consent.md";

const CONSENT_FOLDERS = [".agents", ".agents/state"];
const MAX_CONSENT_BYTES = 64;

function isRealDirectory(path) {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function openLeaf(path) {
  if (!lstatSync(path).isFile()) return null;
  const nonBlocking = constants.O_NONBLOCK ?? 0;
  const noFollow = constants.O_NOFOLLOW ?? 0;
  return openSync(path, constants.O_RDONLY | noFollow | nonBlocking);
}

export function consentState(workspace) {
  const folders = CONSENT_FOLDERS.map((rel) =>
    join(workspace, ...rel.split("/")),
  );
  if (!folders.every(isRealDirectory)) return "missing";
  const path = join(workspace, ...CONSENT_REL.split("/"));
  let handle = null;
  try {
    handle = openLeaf(path);
    if (handle === null) return "missing";
    const info = fstatSync(handle);
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_CONSENT_BYTES) {
      return "missing";
    }
    const expected = join(realpathSync(workspace), ...CONSENT_REL.split("/"));
    if (realpathSync(path) !== expected) return "missing";
    const text = readFileSync(handle, "utf8").trim();
    if (text === "program: allowed") return "allowed";
    if (text === "program: refused") return "refused";
    return "missing";
  } catch {
    return "missing";
  } finally {
    if (handle !== null) closeSync(handle);
  }
}
