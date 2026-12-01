import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { root } from "./genericity-patterns.mjs";
import { mergeKit } from "../../payload/core/lib/compiler/kit.mjs";

export const fixtureCore = join(root, "tests", "compiler", "fixtures", "core");
export const goldenDir = join(root, "tests", "compiler", "golden");
export const realCore = join(root, "payload", "core");
export const agencyBin = join(realCore, "bin", "agency.mjs");

export function makeWorkspace({ kit = {}, files = {} } = {}) {
  const workspace = mkdtempSync(join(tmpdir(), "mca-ws-"));
  const seed = join(root, "payload", "workspace");
  cpSync(seed, join(workspace, ".agents"), { recursive: true });
  const kitPath = join(workspace, ".agents", "kit.json");
  const defaults = join(realCore, "defaults", "kit.json");
  const merged = mergeKit(JSON.parse(readFileSync(defaults, "utf8")), kit);
  writeFileSync(kitPath, `${JSON.stringify(merged, null, 2)}\n`);
  for (const [path, text] of Object.entries(files)) put(workspace, path, text);
  return workspace;
}

export function put(workspace, path, text) {
  const abs = join(workspace, path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
}

export function read(workspace, path) {
  return readFileSync(join(workspace, path), "utf8");
}
