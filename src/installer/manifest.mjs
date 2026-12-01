import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { InstallerError } from "./confine.mjs";
import { mergeKit } from "../../payload/core/lib/compiler/kit.mjs";

export const LOCK_SCHEMA = 1;
export const LOCK_REL = ".agents/kit.lock.json";
export const KIT_REL = ".agents/kit.json";
export const BLOCK_FILES = ["AGENTS.md", "CLAUDE.md"];

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function byName(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export function emptyLock() {
  return {
    schema: LOCK_SCHEMA,
    engineVersion: null,
    entries: [],
    thirdParty: [],
  };
}

function normalizeEntry(entry) {
  return {
    path: entry.path,
    mode: entry.mode,
    sha256: entry.sha256 ?? null,
    target: entry.target ?? null,
    keys: entry.keys ?? null,
    prior: entry.prior ?? null,
    backup: entry.backup ?? null,
  };
}

export function readLock(workspace) {
  const file = join(workspace, LOCK_REL);
  if (!existsSync(file)) return emptyLock();
  let lock;
  try {
    lock = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new InstallerError("LOCK_INVALID", `Invalid JSON in ${file}`);
  }
  if (!Number.isInteger(lock?.schema) || lock.schema > LOCK_SCHEMA) {
    throw new InstallerError(
      "LOCK_SCHEMA_NEWER",
      "kit.lock.json uses a newer schema than this kit understands",
    );
  }
  if (!Array.isArray(lock.entries) || !Array.isArray(lock.thirdParty ?? [])) {
    throw new InstallerError("LOCK_INVALID", `Malformed entries in ${file}`);
  }
  return { ...emptyLock(), ...lock, thirdParty: lock.thirdParty ?? [] };
}

export function createManifest(lock = emptyLock()) {
  const entries = new Map(
    lock.entries.map((entry) => [entry.path, normalizeEntry(entry)]),
  );
  const thirdParty = new Map(
    lock.thirdParty.map((entry) => [entry.name, entry]),
  );
  const state = { engineVersion: lock.engineVersion };
  return {
    get engineVersion() {
      return state.engineVersion;
    },
    setEngineVersion(id) {
      state.engineVersion = id;
    },
    get: (path) => entries.get(path),
    upsert(entry) {
      entries.set(entry.path, normalizeEntry(entry));
    },
    remove: (path) => entries.delete(path),
    list: () => [...entries.values()].sort((a, b) => byName(a.path, b.path)),
    thirdPartyGet: (name) => thirdParty.get(name),
    thirdPartyUpsert: (entry) => thirdParty.set(entry.name, entry),
    thirdPartyRemove: (name) => thirdParty.delete(name),
    thirdPartyList: () =>
      [...thirdParty.values()].sort((a, b) => byName(a.name, b.name)),
    serialize() {
      return `${JSON.stringify(
        {
          schema: LOCK_SCHEMA,
          engineVersion: state.engineVersion,
          entries: this.list(),
          thirdParty: this.thirdPartyList(),
        },
        null,
        2,
      )}\n`;
    },
  };
}

export function readKitConfig(workspace) {
  const file = join(workspace, KIT_REL);
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("not an object");
    return parsed;
  } catch {
    throw new InstallerError(
      "KIT_INVALID",
      `${file} is not valid JSON; fix it and run again`,
    );
  }
}

export function loadDefaults(payloadRoot) {
  return JSON.parse(
    readFileSync(join(payloadRoot, "core", "defaults", "kit.json"), "utf8"),
  );
}

export function effectiveKit(workspace, payloadRoot) {
  const defaults = loadDefaults(payloadRoot);
  const own = readKitConfig(workspace);
  return own === null ? defaults : mergeKit(defaults, own);
}

export function workspaceEngineHome(workspace, kitConfig) {
  const home = kitConfig?.engine?.home;
  if (typeof home !== "string" || home === "") return null;
  return resolve(workspace, home);
}

export function relativeEngineHome(workspace, engineDir) {
  const rel = relative(workspace, engineDir);
  return isAbsolute(rel) ? engineDir : rel;
}

export function isValidWorkspace(workspace, engineDir) {
  let kit;
  try {
    kit = readKitConfig(workspace);
  } catch {
    return false;
  }
  const home = workspaceEngineHome(workspace, kit);
  if (home === null) return false;
  try {
    return realpathSync(home) === realpathSync(engineDir);
  } catch {
    return false;
  }
}
