import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

export const GATED_SKILLS = ["impeccable", "design-taste-frontend"];

export const PROGRAM_FACTS = {
  impeccable:
    "Impeccable's program downloads a binary, can upload audit and critique reports when this machine was ever signed in to it, and sends telemetry.",
  "design-taste-frontend":
    "design-taste-frontend's scripts launch Chrome, fetch from a CDN (jsDelivr), and its Stop hook runs a check every time the agent stops (up to 600 seconds).",
};

export function isGatedSkill(skill) {
  return GATED_SKILLS.includes(skill);
}

export function consentRel(skill = "impeccable") {
  if (!isGatedSkill(skill)) throw new Error(`Not a gated skill: ${skill}`);
  return `.agents/state/${skill}-consent.md`;
}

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

export function consentState(workspace, skill = "impeccable") {
  const rel = consentRel(skill);
  const folders = CONSENT_FOLDERS.map((rel) =>
    join(workspace, ...rel.split("/")),
  );
  if (!folders.every(isRealDirectory)) return "missing";
  const path = join(workspace, ...rel.split("/"));
  let handle = null;
  try {
    handle = openLeaf(path);
    if (handle === null) return "missing";
    const info = fstatSync(handle);
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_CONSENT_BYTES) {
      return "missing";
    }
    const expected = join(realpathSync(workspace), ...rel.split("/"));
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

const ANSWER_TEXT = {
  allowed: "program: allowed\n",
  refused: "program: refused\n",
};

function leafIsLinked(path) {
  try {
    const info = lstatSync(path);
    return !info.isFile() || info.nlink !== 1;
  } catch (error) {
    return error.code !== "ENOENT";
  }
}

function prepareConsentFolder(workspace, create, skill) {
  const rel = consentRel(skill);
  if (!isRealDirectory(workspace)) return null;
  const agents = join(workspace, ".agents");
  if (!isRealDirectory(agents)) return null;
  const state = join(agents, "state");
  try {
    lstatSync(state);
  } catch (error) {
    if (error.code !== "ENOENT" || !create) return null;
    mkdirSync(state);
  }
  if (!isRealDirectory(state)) return null;
  const expected = join(realpathSync(workspace), ...rel.split("/"));
  const path = join(workspace, ...rel.split("/"));
  if (join(realpathSync(state), `${skill}-consent.md`) !== expected) {
    return null;
  }
  return leafIsLinked(path) ? null : path;
}

export function writeConsent(workspace, answer, skill = "impeccable") {
  const path = prepareConsentFolder(workspace, true, skill);
  if (path === null) return null;
  const temp = `${path}.${process.pid}.tmp`;
  const handle = openSync(
    temp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    0o644,
  );
  try {
    writeSync(handle, ANSWER_TEXT[answer]);
  } finally {
    closeSync(handle);
  }
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
  return path;
}

export function clearConsent(workspace, skill = "impeccable") {
  const path = prepareConsentFolder(workspace, false, skill);
  if (path === null) return false;
  try {
    unlinkSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return true;
}
