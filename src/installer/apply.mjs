import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir as osHomedir } from "node:os";
import { dirname, join } from "node:path";
import { createBackups } from "./backup.mjs";
import { createConfinement, InstallerError } from "./confine.mjs";
import { findChildRepos } from "./detect.mjs";
import {
  currentVersion,
  installVersion,
  registerWorkspace,
  requireEngine,
} from "./engine.mjs";
import {
  isEmptyObject,
  mergeOwned,
  parseJsonObject,
  renderJson,
} from "./json-merge.mjs";
import {
  classifyLink,
  copyTree,
  inspectSpecs,
  linkSpecs,
  listSkillNames,
  listTree,
  treeHash,
} from "./links.mjs";
import {
  BLOCK_FILES,
  KIT_REL,
  LOCK_REL,
  createManifest,
  effectiveKit,
  loadDefaults,
  readKitConfig,
  readLock,
  relativeEngineHome,
  sha256,
  workspaceEngineHome,
} from "./manifest.mjs";
import { extractBlock } from "./md-block.mjs";
import { plannedFiles, readConnectors } from "./plan.mjs";
import { parseFrontmatter } from "../../payload/core/lib/frontmatter.mjs";
import { generatedBy } from "../../payload/core/lib/compiler/targets/shared.mjs";

export function createReport() {
  const report = {
    changes: [],
    skipped: [],
    conflicts: [],
    notices: [],
    snippets: [],
    attention: false,
    change(action, path, detail) {
      report.changes.push({ action, path, detail });
    },
    skip(path, reason, refused = false) {
      report.skipped.push({ path, reason });
      if (refused) report.attention = true;
    },
    conflict(path, newPath) {
      report.conflicts.push({ path, newPath });
    },
    notice(message) {
      report.notices.push(message);
    },
    snippet(path, text) {
      report.snippets.push({ path, text });
    },
  };
  return report;
}

export function openSession({
  workspace,
  engineHome,
  homedir = osHomedir(),
  now = Date.now,
  options = {},
  engineDir,
}) {
  const ws = realpathSync(workspace);
  const dir =
    engineDir ?? requireEngine({ engineHome, homedir, workspace: ws });
  const repos = findChildRepos(ws);
  const confinement = createConfinement({
    workspace: ws,
    engine: dir,
    childRepos: repos,
  });
  const manifest = createManifest(readLock(ws));
  return {
    ws,
    engineDir: dir,
    engineRoot: confinement.engineRoot,
    engineVersion: currentVersion(dir),
    payloadRoot: join(confinement.engineRoot, "current", "payload"),
    repos,
    confinement,
    manifest,
    backups: createBackups({ confinement, manifest, now }),
    options,
    now,
    homedir,
    report: createReport(),
  };
}

export function sessionKit(session) {
  return effectiveKit(session.ws, session.payloadRoot);
}

export function writeKitConfig(session, config) {
  session.confinement.writeFile(KIT_REL, renderJson(config));
}

function sameRealPath(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

function ensureDir(session, rel) {
  if (existsSync(join(session.ws, rel))) return;
  session.confinement.mkdir(rel);
  session.report.change("mkdir", rel);
}

export function seedWorkspace(session, { engineExplicit, harnessOverride }) {
  const { ws, confinement, report, payloadRoot } = session;
  const seedRoot = join(payloadRoot, "workspace");
  for (const file of listTree(seedRoot)) {
    const dest = `.agents/${file.rel}`;
    if (existsSync(join(ws, dest))) continue;
    confinement.writeFile(dest, readFileSync(file.abs));
    report.change("seed", dest);
  }
  const home = relativeEngineHome(ws, session.engineRoot);
  const current = readKitConfig(ws);
  if (current === null) {
    const seed = loadDefaults(payloadRoot);
    seed.engine = { ...seed.engine, home };
    seed.workspace = { ...seed.workspace, repos: session.repos };
    if (harnessOverride) {
      for (const id of Object.keys(seed.harnesses)) {
        seed.harnesses[id].enabled = harnessOverride.includes(id);
      }
    }
    writeKitConfig(session, seed);
    report.change("create", KIT_REL);
  } else {
    const recorded = workspaceEngineHome(ws, current);
    const same =
      recorded !== null && sameRealPath(recorded, session.engineRoot);
    if (!same && (recorded === null || engineExplicit)) {
      current.engine = { ...current.engine, home };
      writeKitConfig(session, current);
      report.change("update", KIT_REL, "engine.home");
    }
    if (harnessOverride) {
      report.notice(
        "--harness ignored: kit.json already exists; edit harnesses there",
      );
    }
  }
  const kit = sessionKit(session);
  for (const folder of kit.state?.folders ?? []) {
    if (typeof folder !== "string" || folder === "") {
      throw new InstallerError("KIT_INVALID", "kit.json state.folders entry");
    }
    ensureDir(session, `.agents/${folder}`);
  }
  ensureDir(session, ".agents/memory");
}

function applyLink(session, item, blocked) {
  const { confinement, manifest, report } = session;
  if (item.needs && blocked.has(item.needs)) {
    report.skip(item.rel, `${item.needs} was skipped`);
    blocked.add(item.rel);
    return;
  }
  if (item.state === "foreign") {
    report.skip(item.rel, "exists and is not a kit link; left alone");
    blocked.add(item.rel);
    return;
  }
  const entry = manifest.get(item.rel);
  if (!item.copy) {
    if (item.state === "copy-edited") {
      report.skip(item.rel, "locally edited copy kept; remove it to link");
      blocked.add(item.rel);
      return;
    }
    if (item.state !== "ok") {
      if (item.state !== "absent") confinement.remove(item.rel);
      confinement.symlink(item.expected, item.rel);
      report.change("link", item.rel, item.expected);
    }
    manifest.upsert({ path: item.rel, mode: "linked", target: item.expected });
    return;
  }
  const hash = treeHash(item.target);
  if (item.state === "copy-edited") {
    copyTree(confinement, item.target, `.agents/.upgrade/${item.rel}.new`);
    report.conflict(item.rel, `.agents/.upgrade/${item.rel}.new`);
    return;
  }
  if (item.state === "copy-clean" && entry.sha256 === hash) return;
  if (item.state !== "absent") confinement.remove(item.rel);
  copyTree(confinement, item.target, item.rel);
  report.change("copy", item.rel);
  manifest.upsert({ path: item.rel, mode: "copied", sha256: hash });
}

export function applyLinks(session) {
  const { ws, engineRoot, manifest, confinement, report, payloadRoot } =
    session;
  const kit = sessionKit(session);
  const specs = linkSpecs({
    workspace: ws,
    engineRoot,
    skillNames: listSkillNames(payloadRoot),
    kit,
    copy: session.options.copy,
  }).map((spec) => ({
    ...spec,
    copy: spec.copy || manifest.get(spec.rel)?.mode === "copied",
  }));
  const blocked = new Set();
  for (const item of inspectSpecs(specs, {
    workspace: ws,
    engineRoot,
    manifest,
  })) {
    applyLink(session, item, blocked);
  }
  const wanted = new Set(specs.map((spec) => spec.rel));
  for (const entry of manifest.list()) {
    const retired =
      /^\.(agents|claude)\/skills\/agency-/.test(entry.path) &&
      !wanted.has(entry.path);
    if (!retired) continue;
    const found = classifyLink({
      abs: join(ws, entry.path),
      expected: entry.target ?? "",
      engineRoot,
      entry,
    });
    if (found.state !== "absent" && found.state !== "foreign") {
      confinement.remove(entry.path);
      report.change("remove", entry.path, "skill no longer shipped");
    }
    manifest.remove(entry.path);
  }
}

function isGeneratedPath(path) {
  return (
    BLOCK_FILES.includes(path) ||
    path.startsWith(".claude/agents/") ||
    path.startsWith(".agents/agents/")
  );
}

function digestOf(path, text) {
  if (!BLOCK_FILES.includes(path)) return sha256(text);
  try {
    const block = extractBlock(text);
    return block === null ? null : sha256(block);
  } catch {
    return null;
  }
}

function collectEdited(session) {
  const stash = new Map();
  for (const entry of session.manifest.list()) {
    if (entry.mode !== "created" && entry.mode !== "merged") continue;
    if (!isGeneratedPath(entry.path)) continue;
    const abs = join(session.ws, entry.path);
    if (!existsSync(abs)) continue;
    const text = readFileSync(abs, "utf8");
    const digest = digestOf(entry.path, text);
    if (digest !== null && digest !== entry.sha256) stash.set(entry.path, text);
  }
  return stash;
}

function runSync(session) {
  const script = join(session.payloadRoot, "core", "bin", "agency.mjs");
  const run = spawnSync(
    process.execPath,
    [script, "sync", "--workspace", session.ws],
    { encoding: "utf8", cwd: session.ws },
  );
  const lines = run.stdout.split("\n").filter(Boolean);
  if (!lines.some((line) => line.startsWith("AGENTS.md block:"))) {
    throw new InstallerError(
      "SYNC_FAILED",
      `sync failed: ${(run.stderr || run.stdout).trim() || "no output"}`,
    );
  }
  return {
    written: lines.filter((l) => l.startsWith("wrote ")).map((l) => l.slice(6)),
    skipped: lines
      .filter((l) => l.startsWith("skipped "))
      .map((l) => {
        const rest = l.slice(8);
        const at = rest.indexOf(": ");
        return { path: rest.slice(0, at), reason: rest.slice(at + 2) };
      }),
  };
}

function generatedAgentFiles(ws) {
  const found = [];
  const claudeDir = join(ws, ".claude", "agents");
  if (existsSync(claudeDir)) {
    for (const name of readdirSync(claudeDir)) {
      if (name.endsWith(".md")) found.push(`.claude/agents/${name}`);
    }
  }
  const agentsDir = join(ws, ".agents", "agents");
  if (existsSync(agentsDir)) {
    for (const name of readdirSync(agentsDir)) {
      if (existsSync(join(agentsDir, name, "agent.md"))) {
        found.push(`.agents/agents/${name}/agent.md`);
      }
    }
  }
  return found.sort();
}

function isGeneratedText(text) {
  try {
    return parseFrontmatter(text).data["generated-by"] === generatedBy;
  } catch {
    return false;
  }
}

export function applySync(session) {
  const { ws, manifest, confinement, report, backups } = session;
  const kit = sessionKit(session);
  let planned;
  try {
    planned = plannedFiles(join(session.payloadRoot, "core"), ws, kit);
  } catch (error) {
    throw new InstallerError("SYNC_FAILED", error.message);
  }
  const blocks = planned.filter((file) => file.kind === "block");
  const backupFor = new Map(
    blocks.map((file) => [file.path, backups.ensure(file.path)]),
  );
  const existed = new Set(
    planned.filter((f) => existsSync(join(ws, f.path))).map((f) => f.path),
  );
  const stash = collectEdited(session);
  const result = runSync(session);
  const conflicted = new Set();
  for (const [path, text] of stash) {
    const abs = join(ws, path);
    const next = readFileSync(abs, "utf8");
    if (next === text) continue;
    confinement.writeFile(path, text);
    conflicted.add(path);
    if (digestOf(path, next) === manifest.get(path)?.sha256) continue;
    const newPath = `.agents/.upgrade/${path}.new`;
    confinement.writeFile(newPath, next);
    report.conflict(path, newPath);
  }
  for (const path of result.written) {
    if (conflicted.has(path)) continue;
    const verb = existed.has(path)
      ? backupFor.get(path)
        ? "merge"
        : "update"
      : "create";
    report.change(verb, path);
  }
  for (const item of result.skipped) {
    report.skip(item.path, item.reason, !item.reason.includes("generated-by"));
  }
  for (const path of generatedAgentFiles(ws)) {
    const text = readFileSync(join(ws, path), "utf8");
    if (!isGeneratedText(text)) continue;
    const entry = manifest.get(path);
    manifest.upsert({
      path,
      mode: "created",
      sha256: conflicted.has(path) && entry ? entry.sha256 : sha256(text),
    });
  }
  for (const file of blocks) {
    const abs = join(ws, file.path);
    if (!existsSync(abs)) continue;
    let block;
    try {
      block = extractBlock(readFileSync(abs, "utf8"));
    } catch {
      continue;
    }
    if (block === null) continue;
    const entry = manifest.get(file.path);
    const backup = entry ? entry.backup : backupFor.get(file.path);
    manifest.upsert({
      path: file.path,
      mode: entry?.mode ?? (backup === null ? "created" : "merged"),
      sha256: conflicted.has(file.path) && entry ? entry.sha256 : sha256(block),
      backup,
    });
  }
  for (const [path] of stash) {
    if (!conflicted.has(path)) {
      confinement.remove(`.agents/.upgrade/${path}.new`);
    }
  }
}

export function hookSettingsEntries() {
  return [];
}

function settingsEntries(kit, connectors) {
  const known = new Set(connectors.map((item) => item.name));
  const enabled = connectors.filter((item) => item.enabled).map((i) => i.name);
  const entries = [];
  if (kit.memory?.claudeAutoMemory !== "on") {
    entries.push(["autoMemoryEnabled", false]);
  }
  entries.push(["enableAllProjectMcpServers", false]);
  entries.push([
    "enabledMcpjsonServers",
    (current) => [
      ...(Array.isArray(current)
        ? current.filter((name) => !known.has(name))
        : []),
      ...enabled,
    ],
  ]);
  entries.push(...hookSettingsEntries(kit));
  return entries;
}

function mcpEntries(connectors) {
  return connectors
    .filter((item) => item.enabled)
    .map((item) => [
      `mcpServers.${item.name}`,
      { command: item.command, args: item.args },
    ]);
}

export function mergeJsonFile(session, rel, desired) {
  const { ws, confinement, manifest, report, backups } = session;
  const abs = join(ws, rel);
  const entry = manifest.get(rel);
  if (!existsSync(abs)) {
    if (desired.length === 0) {
      manifest.remove(rel);
      return;
    }
    const merged = mergeOwned({}, desired);
    const text = renderJson(merged.value);
    confinement.writeFile(rel, text);
    report.change("create", rel);
    manifest.upsert({
      path: rel,
      mode: "created",
      sha256: sha256(text),
      keys: merged.keys,
      prior: merged.prior,
    });
    return;
  }
  if (desired.length === 0 && !entry) return;
  const text = readFileSync(abs, "utf8");
  const parsed = parseJsonObject(text);
  if (!parsed.ok) {
    report.skip(rel, `not plain JSON (${parsed.reason}); left untouched`);
    report.snippet(rel, renderJson(mergeOwned({}, desired).value));
    return;
  }
  const merged = mergeOwned(parsed.value, desired, entry ?? {});
  if (
    entry?.mode === "created" &&
    isEmptyObject(merged.value) &&
    desired.length === 0
  ) {
    confinement.remove(rel);
    manifest.remove(rel);
    report.change("remove", rel, "no kit entries left");
    return;
  }
  const changed = JSON.stringify(merged.value) !== JSON.stringify(parsed.value);
  let backup = entry ? entry.backup : null;
  let digest = entry?.sha256 ?? sha256(text);
  if (changed) {
    backup = entry ? entry.backup : backups.ensure(rel);
    const next = renderJson(merged.value);
    confinement.writeFile(rel, next);
    digest = sha256(next);
    report.change("merge", rel, backup ? `backup ${backup}` : undefined);
  }
  manifest.upsert({
    path: rel,
    mode: entry?.mode ?? "merged",
    sha256: digest,
    keys: merged.keys,
    prior: merged.prior,
    backup,
  });
}

export function applyConfig(session) {
  const kit = sessionKit(session);
  if (kit.harnesses?.claude?.enabled !== true) return;
  const connectors = readConnectors(kit);
  mergeJsonFile(
    session,
    ".claude/settings.json",
    settingsEntries(kit, connectors),
  );
  mergeJsonFile(session, ".mcp.json", mcpEntries(connectors));
}

export function writeLock(session) {
  const { ws, manifest, confinement, report } = session;
  manifest.setEngineVersion(session.engineVersion);
  const text = manifest.serialize();
  const abs = join(ws, LOCK_REL);
  const existed = existsSync(abs);
  if (existed && readFileSync(abs, "utf8") === text) return;
  confinement.writeFile(LOCK_REL, text);
  report.change(existed ? "update" : "create", LOCK_REL);
}

export function convergeBase(session, seedOptions = {}) {
  seedWorkspace(session, seedOptions);
  applyLinks(session);
  applySync(session);
  applyConfig(session);
}

export function setConnector(session, name, enabled) {
  const config = readKitConfig(session.ws);
  if (config === null) {
    throw new InstallerError("NOT_A_WORKSPACE", "No .agents/kit.json here");
  }
  const kit = sessionKit(session);
  const list = readConnectors(kit);
  const found = list.find((item) => item.name === name);
  if (!found) {
    throw new InstallerError(
      "CONNECTOR_UNKNOWN",
      `Unknown connector ${name}. Known: ${list.map((i) => i.name).join(", ") || "none"}`,
    );
  }
  const next = list.map((item) =>
    item.name === name ? { ...item, enabled } : item,
  );
  if (found.enabled !== enabled || !Array.isArray(config.connectors)) {
    config.connectors = next;
    writeKitConfig(session, config);
    session.report.change(
      "update",
      KIT_REL,
      `connector ${name} ${enabled ? "on" : "off"}`,
    );
  }
  applyConfig(session);
  writeLock(session);
}

export function pruneEmpty(session, rel) {
  let dir = dirname(join(session.ws, rel));
  while (dir !== session.ws && dir.startsWith(session.ws)) {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    if (names.length > 0) return;
    session.confinement.remove(dir);
    dir = dirname(dir);
  }
}

export async function applyInit({
  workspace,
  engine,
  packageRoot,
  homedir,
  now,
  options,
  harnessOverride,
  engineExplicit,
  installSkills,
}) {
  const installed = installVersion({
    engineHome: engine.path,
    packageRoot,
    homedir,
    workspace,
    now,
  });
  const session = openSession({
    workspace,
    engineDir: installed.engine,
    homedir,
    now,
    options,
  });
  convergeBase(session, { engineExplicit, harnessOverride });
  if (installSkills) await installSkills(session);
  writeLock(session);
  registerWorkspace({
    workspacePath: session.ws,
    engineHome: installed.engine,
    homedir,
  });
  return { session, installed };
}
