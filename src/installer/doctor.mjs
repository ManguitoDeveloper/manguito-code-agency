import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { assertEnginePermissions } from "./confine.mjs";
import { detectHarnesses, findGitRoot } from "./detect.mjs";
import {
  currentVersion,
  listWorkspaces,
  requireEngine,
  verifyVersion,
} from "./engine.mjs";
import { parseJsonObject } from "./json-merge.mjs";
import { treeHash } from "./links.mjs";
import { BLOCK_FILES, effectiveKit, readLock, sha256 } from "./manifest.mjs";
import { extractBlock, hasLine } from "./md-block.mjs";
import { readConnectors } from "./plan.mjs";

const ANTIGRAVITY_CAP_BYTES = 24 * 1024;

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function readJsonObject(path) {
  const text = readText(path);
  if (text === null) return null;
  const parsed = parseJsonObject(text);
  return parsed.ok ? parsed.value : undefined;
}

function checkEngine(add, { engineHome, homedir }) {
  let dir;
  try {
    dir = requireEngine({ engineHome, homedir });
  } catch (error) {
    add("engine", "fail", `${error.message} [${error.code}]`);
    return null;
  }
  const id = currentVersion(dir);
  if (id === null) {
    add("engine", "fail", `${dir} has no current version`);
    return null;
  }
  add("engine", "ok", `${dir} version ${id}`);
  try {
    assertEnginePermissions(dir);
    add(
      "engine-permissions",
      "ok",
      "owned by you, not group or world writable",
    );
  } catch (error) {
    add("engine-permissions", "fail", `${error.message} [${error.code}]`);
  }
  const drift = verifyVersion(dir, id);
  if (drift.clean) add("engine-drift", "ok", "files match MANIFEST.json");
  else {
    const parts = [
      ...drift.modified.map((p) => `modified ${p}`),
      ...drift.missing.map((p) => `missing ${p}`),
      ...drift.extra.map((p) => `extra ${p}`),
    ];
    add(
      "engine-drift",
      "fail",
      `hand edits inside the engine: ${parts.join(", ")}`,
    );
  }
  return { dir, id };
}

function checkLinks(add, ws, lock) {
  const bad = [];
  let count = 0;
  for (const entry of lock.entries) {
    const abs = join(ws, entry.path);
    if (entry.mode === "linked") {
      count += 1;
      if (!existsSync(abs)) bad.push(`${entry.path} (broken or missing)`);
    } else if (entry.mode === "copied") {
      count += 1;
      if (!existsSync(abs)) bad.push(`${entry.path} (missing)`);
      else if (treeHash(abs) !== entry.sha256)
        bad.push(`${entry.path} (edited copy)`);
    }
  }
  if (bad.length === 0)
    add("links", "ok", `${count} links and copies in place`);
  else add("links", "fail", `${bad.join("; ")}; run mca init or mca upgrade`);
}

function checkGenerated(add, ws, lock) {
  const edited = [];
  const missing = [];
  for (const entry of lock.entries) {
    if (entry.mode !== "created" || BLOCK_FILES.includes(entry.path)) continue;
    const abs = join(ws, entry.path);
    if (!existsSync(abs)) missing.push(entry.path);
    else if (sha256(readFileSync(abs)) !== entry.sha256)
      edited.push(entry.path);
  }
  if (missing.length > 0) {
    add("generated", "warn", `missing: ${missing.join(", ")}; run mca sync`);
  } else if (edited.length > 0) {
    add("generated", "warn", `locally edited: ${edited.join(", ")}`);
  } else add("generated", "ok", "generated files match the lock");
}

function checkMarkdown(add, ws, kit) {
  const agents = readText(join(ws, "AGENTS.md"));
  let block;
  try {
    block = agents === null ? null : extractBlock(agents);
  } catch (error) {
    add("agents-md", "fail", error.message);
    return;
  }
  if (block === null) {
    add("agents-md", "fail", "AGENTS.md has no managed block; run mca init");
    return;
  }
  const bytes = Buffer.byteLength(block);
  const limit = kit.budget?.alwaysOnBytes ?? 12000;
  if (bytes > limit) {
    add("budget", "fail", `AGENTS.md block is ${bytes} bytes, over ${limit}`);
  } else add("budget", "ok", `AGENTS.md block is ${bytes} of ${limit} bytes`);
  const gemini = readText(join(ws, "GEMINI.md"));
  const combined = Buffer.byteLength(agents) + Buffer.byteLength(gemini ?? "");
  if (gemini !== null && combined > ANTIGRAVITY_CAP_BYTES) {
    add(
      "gemini-size",
      "warn",
      `AGENTS.md + GEMINI.md is ${combined} bytes, over 24 KB`,
    );
  }
  if (kit.harnesses?.claude?.enabled === true) {
    const claude = readText(join(ws, "CLAUDE.md"));
    if (claude !== null && hasLine(claude, "@AGENTS.md"))
      add("claude-import", "ok", "CLAUDE.md imports @AGENTS.md");
    else
      add(
        "claude-import",
        "fail",
        "CLAUDE.md is missing the @AGENTS.md import",
      );
  }
}

function checkClaudeSettings(add, ws, kit, homedir) {
  if (kit.harnesses?.claude?.enabled !== true) return;
  const settings = readJsonObject(join(ws, ".claude", "settings.json"));
  if (settings === undefined) {
    add(
      "auto-memory",
      "warn",
      ".claude/settings.json is not plain JSON; cannot verify",
    );
  } else if (kit.memory?.claudeAutoMemory === "off") {
    if (settings?.autoMemoryEnabled === false)
      add("auto-memory", "ok", "Claude auto-memory is off");
    else
      add(
        "auto-memory",
        "warn",
        "autoMemoryEnabled is not false; run mca init",
      );
  }
  const connectors = readConnectors(kit);
  const enabled = connectors.filter((item) => item.enabled).map((i) => i.name);
  const mcp = readJsonObject(join(ws, ".mcp.json"));
  const listed = Array.isArray(settings?.enabledMcpjsonServers)
    ? settings.enabledMcpjsonServers
    : [];
  const missing = enabled.filter(
    (name) => !mcp?.mcpServers?.[name] || !listed.includes(name),
  );
  if (missing.length > 0) {
    add(
      "connectors",
      "warn",
      `enabled but not wired: ${missing.join(", ")}; run mca connectors on`,
    );
  } else {
    add(
      "connectors",
      "ok",
      enabled.length === 0 ? "none enabled" : `enabled: ${enabled.join(", ")}`,
    );
  }
  const user = readJsonObject(join(homedir, ".claude.json"));
  const outside = Object.keys(user?.mcpServers ?? {});
  if (outside.length > 0) {
    add(
      "connectors-outside",
      "warn",
      `user-level connectors (reported only): ${outside.join(", ")}`,
    );
  }
}

export function runDoctor({
  workspace,
  engineHome,
  homedir,
  pathOptions = {},
}) {
  const checks = [];
  const add = (id, status, message) => checks.push({ id, status, message });
  const ws = realpathSync(workspace);
  const engine = checkEngine(add, { engineHome, homedir });
  const lock = readLock(ws);
  const root = engine ? join(engine.dir, "current", "payload") : null;
  if (engine) {
    if (lock.engineVersion === engine.id)
      add("workspace-version", "ok", `workspace is on ${engine.id}`);
    else
      add(
        "workspace-version",
        "warn",
        `workspace is on ${lock.engineVersion ?? "none"}, engine current is ${engine.id}; run mca upgrade`,
      );
    const registered = listWorkspaces({ engineHome: engine.dir, homedir });
    add(
      "registry",
      registered.includes(ws) ? "ok" : "warn",
      registered.includes(ws)
        ? "registered with the engine"
        : "not registered; run mca init",
    );
  }
  const gitRoot = findGitRoot(ws);
  if (gitRoot === null)
    add("git", "ok", "workspace is outside any git work tree");
  else add("git", "fail", `workspace is inside the git work tree ${gitRoot}`);
  const detection = detectHarnesses(ws, pathOptions);
  const found = Object.entries(detection.harnesses)
    .map(
      ([id, info]) =>
        `${id}: ${info.detected ? info.signals.join(", ") : "not detected"}`,
    )
    .join("; ");
  add("harnesses", "ok", found);
  if (detection.unsupported.length > 0) {
    add(
      "harnesses-unsupported",
      "warn",
      `not supported in v1: ${detection.unsupported.join(", ")}`,
    );
  }
  checkLinks(add, ws, lock);
  checkGenerated(add, ws, lock);
  if (root) {
    const kit = effectiveKit(ws, root);
    checkMarkdown(add, ws, kit);
    checkClaudeSettings(add, ws, kit, homedir);
  }
  for (const owned of lock.thirdParty) {
    if (!existsSync(join(ws, ".agents", "skills", owned.name, "SKILL.md")))
      add(
        "third-party",
        "warn",
        `${owned.name} is recorded but its files are missing`,
      );
  }
  return { ok: !checks.some((c) => c.status === "fail"), checks };
}

export function runStatus({ workspace, engineHome, homedir }) {
  const ws = realpathSync(workspace);
  const lock = readLock(ws);
  const status = {
    workspace: ws,
    engine: null,
    version: null,
    installed: lock.engineVersion,
  };
  try {
    const dir = requireEngine({ engineHome, homedir });
    status.engine = dir;
    status.version = currentVersion(dir);
    const kit = effectiveKit(ws, join(dir, "current", "payload"));
    status.harnesses = Object.entries(kit.harnesses ?? {})
      .filter(([, h]) => h.enabled === true)
      .map(([id]) => id);
    status.connectors = readConnectors(kit).map(
      (item) => `${item.name}: ${item.enabled ? "on" : "off"}`,
    );
    status.registered = listWorkspaces({ engineHome: dir, homedir }).includes(
      ws,
    );
  } catch (error) {
    status.problem = `${error.message}${error.code ? ` [${error.code}]` : ""}`;
  }
  status.links = lock.entries.filter(
    (e) => e.mode === "linked" || e.mode === "copied",
  ).length;
  status.skills = lock.thirdParty.map(
    (s) => `${s.name}@${s.commit.slice(0, 8)}`,
  );
  status.upToDate =
    status.version !== null && status.version === lock.engineVersion;
  return status;
}
