import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPlain, INPUT_KIT } from "../safe-path.mjs";

const here = dirname(fileURLToPath(import.meta.url));

export const defaultCoreDir = join(here, "..", "..");
export const defaultKitPath = join(defaultCoreDir, "defaults", "kit.json");
export const supportedSchema = 1;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function findForbiddenKey(value) {
  if (Array.isArray(value)) {
    return value.map(findForbiddenKey).find((key) => key !== null) ?? null;
  }
  if (!isPlainObject(value)) return null;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) return key;
    const inner = findForbiddenKey(child);
    if (inner !== null) return inner;
  }
  return null;
}

function forbiddenKeyError(key) {
  return new Error(`kit.json key "${key}" is not allowed`);
}

export function mergeKit(base, over) {
  if (!isPlainObject(base) || !isPlainObject(over)) return over;
  const merged = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (FORBIDDEN_KEYS.has(key)) throw forbiddenKeyError(key);
    merged[key] = key in base ? mergeKit(base[key], value) : value;
  }
  return merged;
}

export function lookup(kit, path) {
  return path
    .split(".")
    .reduce((node, key) => (isPlainObject(node) ? node[key] : undefined), kit);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`cannot read ${path}: ${error.message}`, { cause: error });
  }
}

export function workspaceKitPath(workspace) {
  return join(workspace, ".agents", "kit.json");
}

export function loadKit(workspace, defaultsPath = defaultKitPath) {
  const path = workspaceKitPath(workspace);
  assertPlain(workspace, INPUT_KIT);
  if (!existsSync(path)) {
    throw new Error(
      `${workspace} is not a workspace: missing .agents/kit.json`,
    );
  }
  const own = readJson(path);
  const forbidden = findForbiddenKey(own);
  if (forbidden !== null) throw forbiddenKeyError(forbidden);
  const kit = mergeKit(readJson(defaultsPath), own);
  if (!Number.isInteger(kit.schema) || kit.schema > supportedSchema) {
    throw new Error(
      `kit.json schema ${String(kit.schema)} is newer than ${supportedSchema}`,
    );
  }
  return kit;
}
