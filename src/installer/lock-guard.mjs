import { readFileSync } from "node:fs";
import { InstallerError } from "./confine.mjs";
import { antigravityHooksRel, configDocuments } from "./config.mjs";
import { linkSpecs } from "./links.mjs";
import { isWellTypedPrior } from "./prior-policy.mjs";
import { validateCommit, validateRepo } from "./skills.mjs";
import { defaultKitPath } from "../../payload/core/lib/compiler/kit.mjs";
import {
  LEGACY_GROUP_PREFIX,
  LEGACY_SKILL_PREFIX,
  LEGACY_SKILL_ROOTS,
} from "../../payload/core/lib/legacy-names.mjs";
import { antigravityGroupPrefix } from "../../payload/core/lib/compiler/hooks/antigravity.mjs";
import { blockFiles } from "../../payload/core/lib/compiler/managed-block.mjs";
import {
  claudeAllowPath,
  claudeSettingsRel,
  mcpEntries,
} from "../../payload/core/lib/compiler/settings/claude.mjs";
import { allTargets } from "../../payload/core/lib/compiler/targets/index.mjs";
import { INPUT_KIT, OVERLAY_DIRS } from "../../payload/core/lib/safe-path.mjs";

export const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export { INPUT_KIT, OVERLAY_DIRS };

const SHA_RE = /^[0-9a-f]{64}$/;

export function isInputPath(path) {
  if (path === INPUT_KIT) return true;
  return OVERLAY_DIRS.some(
    (dir) =>
      path.startsWith(`${dir}/`) &&
      path.endsWith(".md") &&
      !path.slice(dir.length + 1).includes("/"),
  );
}

export function skillRoot(name) {
  return `.agents/skills/${name}`;
}

export function claudeLink(name) {
  return `.claude/skills/${name}`;
}

const PROBE = "\u0001name\u0001";
const MODES = new Set(["created", "merged", "linked", "copied"]);
const CLASS_MODES = {
  block: ["created", "merged"],
  json: ["created", "merged"],
  link: ["linked", "copied"],
  role: ["created"],
  upgrade: ["created"],
};
const UNSAFE_KEY_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const BACKUP_ROOT = /^\.agents\/\.backup\/\d{8}T\d{6}Z\//;
const UPGRADE_ROOT = ".agents/.upgrade/";

function invalid(message) {
  return new InstallerError("LOCK_INVALID", `kit.lock.json: ${message}`);
}

function matches(value, template, separator) {
  const at = template.indexOf(PROBE);
  if (at === -1) return value === template;
  const head = template.slice(0, at);
  const tail = template.slice(at + PROBE.length);
  if (value.length <= head.length + tail.length) return false;
  if (!value.startsWith(head) || !value.endsWith(tail)) return false;
  return !value
    .slice(head.length, value.length - tail.length)
    .includes(separator);
}

let cache = null;

function kitDocuments() {
  if (cache !== null) return cache;
  const kit = JSON.parse(readFileSync(defaultKitPath, "utf8"));
  const documents = configDocuments(kit);
  const probe = mcpEntries([{ name: PROBE, command: "x", args: [] }]);
  cache = {
    kit,
    documents,
    probeKeys: probe.map(([key]) => key),
    templates: ownedTemplates(kit, documents),
  };
  return cache;
}

function ownedTemplates(kit, documents) {
  const specs = linkSpecs({
    workspace: "/w",
    engineRoot: "/e",
    skillNames: [`mca-${PROBE}`],
    kit,
    copy: false,
  });
  return [
    [
      "block",
      [
        ...blockFiles,
        ...allTargets().flatMap((t) =>
          t.entrypoints(kit).files.map((f) => f.path),
        ),
      ],
    ],
    ["json", documents.map((document) => document.rel)],
    [
      "link",
      [
        ...specs.map((spec) => spec.rel),
        ...LEGACY_SKILL_ROOTS.map(
          (root) => `${root}/${LEGACY_SKILL_PREFIX}${PROBE}`,
        ),
      ],
    ],
    ["role", allTargets().map((t) => t.rolePath(PROBE))],
  ];
}

function keyTemplates(rel) {
  const { documents, probeKeys } = kitDocuments();
  const document = documents.find((item) => item.rel === rel);
  if (document === undefined) return [];
  const keys = document.desired.map(([key]) => key);
  if (rel === ".mcp.json") return [...keys, ...probeKeys];
  if (rel !== antigravityHooksRel) return keys;
  const legacy = keys
    .filter((key) => key.startsWith(antigravityGroupPrefix))
    .map(
      (key) =>
        `${LEGACY_GROUP_PREFIX}${key.slice(antigravityGroupPrefix.length)}`,
    );
  return [...keys, ...legacy];
}

export function assertSafePath(path, label = "path") {
  if (typeof path !== "string" || path === "") {
    throw invalid(`${label} must be a non-empty string`);
  }
  if (path.includes("\0") || path.includes("\\") || path.startsWith("/")) {
    throw invalid(`${label} is not a relative POSIX path: ${path}`);
  }
  const bad = path
    .split("/")
    .some((part) => part === "" || part === "." || part === "..");
  if (bad) throw invalid(`${label} has an empty, '.' or '..' segment: ${path}`);
}

function pathClass(path) {
  if (path.startsWith(UPGRADE_ROOT)) return "upgrade";
  const found = kitDocuments().templates.find(([, templates]) =>
    templates.some((template) => matches(path, template, "/")),
  );
  return found?.[0] ?? null;
}

function assertKeys(entry) {
  const { keys, prior } = entry;
  if (keys === null || keys === undefined) {
    if (prior !== null && prior !== undefined) {
      throw invalid(`prior without keys on ${entry.path}`);
    }
    return;
  }
  if (!Array.isArray(keys) || keys.some((key) => typeof key !== "string")) {
    throw invalid(`keys must be a list of strings on ${entry.path}`);
  }
  const templates = keyTemplates(entry.path);
  for (const key of keys) {
    const segments = key.split(".");
    const safe = segments.every(
      (part) => part !== "" && !UNSAFE_KEY_SEGMENTS.has(part),
    );
    if (!safe || !templates.some((item) => matches(key, item, "."))) {
      throw invalid(`${entry.path} lists a key the kit cannot own: ${key}`);
    }
  }
  if (prior === null || prior === undefined) return;
  const isMap = typeof prior === "object" && !Array.isArray(prior);
  if (!isMap || Object.keys(prior).some((key) => !keys.includes(key))) {
    throw invalid(`prior on ${entry.path} holds keys that are not owned`);
  }
  for (const [key, value] of Object.entries(prior)) {
    if (!isWellTypedPrior(key, value)) {
      throw invalid(`prior of ${key} on ${entry.path} has the wrong type`);
    }
  }
}

const MAX_RULES = 512;
const MAX_RULE_LENGTH = 512;
const RULE_WRAPPERS = ["Bash(", "PowerShell("];

function hasControlCharacter(text) {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function isOwnableRule(rule) {
  if (typeof rule !== "string" || rule === "") return false;
  if (rule.length > MAX_RULE_LENGTH || hasControlCharacter(rule)) return false;
  if (rule === "WebSearch") return true;
  return (
    rule.endsWith(")") &&
    RULE_WRAPPERS.some(
      (head) => rule.startsWith(head) && rule.length > head.length + 1,
    )
  );
}

function assertRuleMap(entry, field) {
  const map = entry[field];
  if (map === undefined || map === null) return;
  const valid = typeof map === "object" && !Array.isArray(map);
  if (!valid) throw invalid(`${field} must be an object on ${entry.path}`);
  for (const [path, list] of Object.entries(map)) {
    if (entry.path !== claudeSettingsRel || path !== claudeAllowPath) {
      throw invalid(`${entry.path} ${field} lists a path the kit cannot own`);
    }
    const ok =
      Array.isArray(list) &&
      list.length <= MAX_RULES &&
      list.every(isOwnableRule) &&
      new Set(list).size === list.length;
    if (!ok) throw invalid(`${field} of ${path} on ${entry.path} is not valid`);
  }
}

function assertBackup(entry) {
  const { backup, path } = entry;
  if (backup === null || backup === undefined) return;
  assertSafePath(backup, "backup");
  const stamp = BACKUP_ROOT.exec(backup)?.[0];
  if (stamp === undefined || backup !== `${stamp}${path}`) {
    throw invalid(`backup of ${path} must be .agents/.backup/<stamp>/${path}`);
  }
}

function assertEntry(entry) {
  if (entry === null || typeof entry !== "object") {
    throw invalid("entry is not an object");
  }
  assertSafePath(entry.path);
  const kind = pathClass(entry.path);
  if (kind === null) {
    throw invalid(`entry path is not kit-owned: ${entry.path}`);
  }
  if (!MODES.has(entry.mode)) {
    throw invalid(`unknown mode on ${entry.path}`);
  }
  if (!CLASS_MODES[kind].includes(entry.mode)) {
    throw invalid(`mode ${entry.mode} is not allowed on ${entry.path}`);
  }
  for (const field of ["sha256", "target"]) {
    const value = entry[field];
    if (value !== null && value !== undefined && typeof value !== "string") {
      throw invalid(`${field} must be a string on ${entry.path}`);
    }
  }
  assertBackup(entry);
  assertKeys(entry);
  assertRuleMap(entry, "items");
  assertRuleMap(entry, "declined");
}

function assertHashes(owned) {
  if (owned.hashes === undefined) return;
  const valid =
    owned.hashes !== null &&
    typeof owned.hashes === "object" &&
    !Array.isArray(owned.hashes);
  if (!valid) throw invalid(`thirdParty ${owned.name} hashes is not an object`);
  for (const [path, digest] of Object.entries(owned.hashes)) {
    if (!owned.files.includes(path) || !SHA_RE.test(digest)) {
      throw invalid(`thirdParty ${owned.name} has a bad hash for ${path}`);
    }
  }
}

function assertThirdParty(owned) {
  if (owned === null || typeof owned !== "object") {
    throw invalid("thirdParty entry is not an object");
  }
  if (typeof owned.name !== "string" || !NAME_RE.test(owned.name)) {
    throw invalid(`thirdParty name is not a valid skill name: ${owned.name}`);
  }
  if (!Array.isArray(owned.files)) {
    throw invalid(`thirdParty ${owned.name} has no files list`);
  }
  for (const file of owned.files) {
    assertSafePath(file, "thirdParty file");
    const inside = file.startsWith(`${skillRoot(owned.name)}/`);
    if (!inside && file !== claudeLink(owned.name)) {
      throw invalid(`thirdParty ${owned.name} lists a foreign file: ${file}`);
    }
  }
  assertSource(owned);
  assertHashes(owned);
  assertProgramMark(owned);
}

function assertProgramMark(owned) {
  const mark = owned.program;
  if (mark === undefined) return;
  if (mark !== "installed" && mark !== "withheld") {
    throw invalid(
      `thirdParty ${owned.name} program is not installed or withheld`,
    );
  }
}

function assertSource(owned) {
  try {
    validateRepo(owned.repo);
    validateCommit(owned.commit);
  } catch (error) {
    throw invalid(`thirdParty ${owned.name}: ${error.message}`);
  }
}

function assertInputs(inputs) {
  if (inputs === undefined) return;
  const valid =
    inputs !== null && typeof inputs === "object" && !Array.isArray(inputs);
  if (!valid) throw invalid("inputs is not an object");
  for (const [path, digest] of Object.entries(inputs)) {
    if (!isInputPath(path) || !SHA_RE.test(digest)) {
      throw invalid(`inputs holds an entry the kit cannot seal: ${path}`);
    }
  }
}

function assertSettings(settings) {
  if (settings === undefined) return;
  const valid =
    settings !== null &&
    typeof settings === "object" &&
    !Array.isArray(settings);
  if (!valid) throw invalid("settings is not an object");
  for (const [path, value] of Object.entries(settings)) {
    const known =
      path === "permissions.defaults" && (value === "on" || value === "off");
    if (!known) {
      throw invalid(`settings holds an entry the kit never writes: ${path}`);
    }
  }
}

export function assertValidLock(lock) {
  assertInputs(lock.inputs);
  assertSettings(lock.settings);
  for (const entry of lock.entries) assertEntry(entry);
  for (const owned of lock.thirdParty) assertThirdParty(owned);
}
