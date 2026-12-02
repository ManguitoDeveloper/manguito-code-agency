import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256, treeHash } from "./digest.mjs";
import { readVerifiedLock } from "./lock-verify.mjs";
import {
  INPUT_KIT,
  OVERLAY_DIRS,
  SafePathError,
  assertPlain,
  overlayNames,
} from "./safe-path.mjs";

export const CORE_REL = ".agents/core";

export function folderInputs(workspace) {
  const rels = [
    INPUT_KIT,
    ...OVERLAY_DIRS.flatMap((dir) =>
      overlayNames(workspace, dir).map((name) => `${dir}/${name}`),
    ),
  ];
  const inputs = {};
  for (const rel of rels) {
    assertPlain(workspace, rel);
    const abs = join(workspace, ...rel.split("/"));
    if (lstatSync(abs, { throwIfNoEntry: false }) === undefined) continue;
    inputs[rel] = sha256(readFileSync(abs));
  }
  return inputs;
}

function changedInputs(workspace, sealed) {
  const current = folderInputs(workspace);
  return [...new Set([...Object.keys(current), ...Object.keys(sealed)])]
    .filter((rel) => current[rel] !== sealed[rel])
    .sort();
}

function copiedCoreProblem(workspace, lock) {
  const entry = lock.entries?.find((item) => item.path === CORE_REL);
  if (entry?.mode !== "copied" || typeof entry.sha256 !== "string") {
    return `${CORE_REL} is a folder the install record does not vouch for; run mca init --force`;
  }
  let actual;
  try {
    actual = treeHash(join(workspace, CORE_REL));
  } catch {
    actual = null;
  }
  return actual === entry.sha256
    ? null
    : `${CORE_REL} no longer matches the copy recorded at the last mca init; run mca init --force`;
}

export function integrityProblem(workspace, { engineDirs }) {
  const verified = readVerifiedLock(workspace, engineDirs);
  if (verified.state === "absent") {
    return "there is no install record (.agents/kit.lock.json); run mca init";
  }
  if (verified.state !== "verified") {
    return "the install record was not written by the kit on this machine; run mca init";
  }
  const { lock } = verified;
  try {
    const changed = changedInputs(workspace, lock.inputs ?? {});
    if (changed.length > 0) {
      return `${changed.join(", ")} changed since the last mca init; run mca init to review them`;
    }
  } catch (error) {
    if (error instanceof SafePathError) return error.message;
    throw error;
  }
  const core = lstatSync(join(workspace, CORE_REL), {
    throwIfNoEntry: false,
  });
  if (core?.isDirectory()) return copiedCoreProblem(workspace, lock);
  return null;
}
