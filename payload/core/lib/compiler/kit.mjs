import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const defaultKitPath = join(
  here,
  "..",
  "..",
  "..",
  "workspace",
  "kit.json",
);
export const defaultCoreDir = join(here, "..", "..");
export const supportedSchema = 1;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function mergeKit(base, over) {
  if (!isPlainObject(base) || !isPlainObject(over)) return over;
  const merged = { ...base };
  for (const [key, value] of Object.entries(over)) {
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
  if (!existsSync(path)) {
    throw new Error(
      `${workspace} is not a workspace: missing .agents/kit.json`,
    );
  }
  const kit = mergeKit(readJson(defaultsPath), readJson(path));
  if (!Number.isInteger(kit.schema) || kit.schema > supportedSchema) {
    throw new Error(
      `kit.json schema ${String(kit.schema)} is newer than ${supportedSchema}`,
    );
  }
  return kit;
}
