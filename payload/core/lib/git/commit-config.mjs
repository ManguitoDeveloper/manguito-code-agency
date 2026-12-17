import { existsSync, lstatSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { readRegularFile } from "../hooks/regular-file.mjs";
import { validRule } from "./commit-rules.mjs";
import { runGit } from "./repo.mjs";
import { parseYamlSubset } from "./yaml-subset.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const CONVENTIONAL_NAME = "@commitlint/config-conventional";
const MAX_CONFIG_BYTES = 256 * 1024;
const MAX_PACKAGE_BYTES = 1024 * 1024;
const MAX_LEVELS = 40;
const HOOK_TIMEOUT_MS = 300;
const CODE_EXTENSIONS = [".js", ".cjs", ".mjs", ".ts", ".cts", ".mts"];
const SEARCH = [
  "package.json",
  ".commitlintrc",
  ".commitlintrc.json",
  ".commitlintrc.yaml",
  ".commitlintrc.yml",
  ".commitlintrc.js",
  ".commitlintrc.cjs",
  ".commitlintrc.mjs",
  "commitlint.config.js",
  "commitlint.config.cjs",
  "commitlint.config.mjs",
  ".commitlintrc.ts",
  ".commitlintrc.cts",
  "commitlint.config.ts",
  "commitlint.config.cts",
  "commitlint.config.mts",
];

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function findRepoRoot(start) {
  let dir = resolve(start);
  for (let level = 0; level < MAX_LEVELS; level += 1) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function codeConfig(file, repoDir) {
  return {
    kind: "code",
    file,
    source: "repo",
    label: `${basename(repoDir)}/${file}`,
    rules: null,
    defaultIgnores: true,
  };
}

function parseConfigText(name, text) {
  if (name === "package.json") {
    try {
      const parsed = JSON.parse(text);
      return isObject(parsed) && Object.hasOwn(parsed, "commitlint")
        ? { ok: true, value: parsed.commitlint }
        : { ok: false, absent: true };
    } catch {
      return { ok: false, absent: true };
    }
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    if (name === ".commitlintrc.json") return { ok: false };
  }
  return parseYamlSubset(text);
}

function extendsConventional(value) {
  if (value === undefined) return { ok: true, base: false };
  if (value === CONVENTIONAL_NAME) return { ok: true, base: true };
  if (Array.isArray(value) && value.length === 0) {
    return { ok: true, base: false };
  }
  if (Array.isArray(value) && value.length === 1) {
    return { ok: value[0] === CONVENTIONAL_NAME, base: true };
  }
  return { ok: false, base: false };
}

function conventionalRules() {
  const rules = parsedRules(
    readRegularFile(
      join(here, "commitlint-conventional.json"),
      MAX_CONFIG_BYTES,
    ),
  );
  return isObject(rules) ? rules : null;
}

function staticRules(config, repoDir, file) {
  if (!isObject(config)) return null;
  if (config.parserPreset !== undefined || config.plugins !== undefined) {
    return null;
  }
  if (
    config.defaultIgnores !== undefined &&
    typeof config.defaultIgnores !== "boolean"
  ) {
    return null;
  }
  const parent = extendsConventional(config.extends);
  if (!parent.ok) return null;
  const own = config.rules === undefined ? {} : config.rules;
  if (!isObject(own)) return null;
  for (const [name, entry] of Object.entries(own)) {
    if (!validRule(name, entry)) return null;
  }
  const inherited = parent.base ? conventionalRules() : {};
  if (inherited === null) return null;
  const rules = { ...inherited, ...own };
  return {
    kind: "static",
    file,
    source: "repo",
    label: `${basename(repoDir)}/${file}`,
    rules,
    defaultIgnores: config.defaultIgnores !== false,
  };
}

function loadRepoFile(repoDir, name) {
  const abs = join(repoDir, name);
  const stat = lstatSync(abs, { throwIfNoEntry: false });
  if (stat === undefined) return null;
  const limit = name === "package.json" ? MAX_PACKAGE_BYTES : MAX_CONFIG_BYTES;
  if (!stat.isFile() || stat.size > limit) {
    return name === "package.json" ? null : codeConfig(name, repoDir);
  }
  if (CODE_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return codeConfig(name, repoDir);
  }
  const text = readRegularFile(abs, limit);
  if (text === null) {
    return name === "package.json" ? null : codeConfig(name, repoDir);
  }
  const parsed = parseConfigText(name, text);
  if (parsed.absent === true) return null;
  if (!parsed.ok) return codeConfig(name, repoDir);
  return staticRules(parsed.value, repoDir, name) ?? codeConfig(name, repoDir);
}

function gitSettings(kit) {
  const git = isObject(kit?.rules?.git) ? kit.rules.git : {};
  return {
    conventional: git.conventionalCommits !== false,
    noAi: git.noAiAttribution !== false,
    overlay: isObject(git.commitRules) ? git.commitRules : {},
  };
}

function parsedRules(text) {
  try {
    return JSON.parse(text ?? "").rules;
  } catch {
    return null;
  }
}

function templateConfig(coreDir, settings) {
  const none = {
    kind: "static",
    file: null,
    source: "template",
    label: "the kit's template",
    rules: null,
    defaultIgnores: true,
    notes: [],
  };
  if (!settings.conventional) return none;
  const text = readRegularFile(
    join(coreDir, "templates", "commitlint.json"),
    MAX_CONFIG_BYTES,
  );
  const base = parsedRules(text);
  if (!isObject(base)) return { ...none, kind: "unreadable" };
  const rules = { ...base };
  const notes = [];
  for (const [name, entry] of Object.entries(settings.overlay)) {
    if (validRule(name, entry)) rules[name] = entry;
    else notes.push(`rules.git.commitRules.${name} is not a valid rule`);
  }
  return { ...none, rules, notes };
}

export function loadCommitConfig({ repoDir, kit, coreDir }) {
  const settings = gitSettings(kit);
  let config = null;
  for (const name of SEARCH) {
    config = loadRepoFile(repoDir, name);
    if (config !== null) break;
  }
  config ??= templateConfig(coreDir, settings);
  return { notes: [], ...config, noAi: settings.noAi };
}

function executableFile(path) {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return false;
    return process.platform === "win32" || (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

export function commitHookInstalled(repoDir) {
  const configured = runGit(repoDir, ["config", "--get", "core.hooksPath"], {
    timeout: HOOK_TIMEOUT_MS,
  });
  const value = configured.ok ? configured.out.trim() : "";
  if (value !== "") {
    const base = value.startsWith("~/")
      ? join(homedir(), value.slice(2))
      : value;
    return executableFile(resolve(repoDir, base, "commit-msg"));
  }
  const gitDir = join(repoDir, ".git");
  const stat = lstatSync(gitDir, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isDirectory()) return false;
  return executableFile(join(gitDir, "hooks", "commit-msg"));
}
