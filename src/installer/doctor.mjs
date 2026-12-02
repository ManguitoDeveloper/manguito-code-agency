import { existsSync, lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { assertEnginePermissions } from "./confine.mjs";
import { detectHarnesses, findGitRoot } from "./detect.mjs";
import {
  currentVersion,
  listWorkspaces,
  requireEngine,
  verifyVersion,
  versionFolders,
} from "./engine.mjs";
import { CORE_REL, copyIsClean, matchesPayload } from "./links.mjs";
import { readLockKey } from "../../payload/core/lib/lock-verify.mjs";
import { LOCK_REL, effectiveKit, emptyLock, readLock } from "./manifest.mjs";
import { trustedEngineDirs } from "../../payload/core/lib/workspace-trust.mjs";
import { isTrustedWorkspace } from "../../payload/core/lib/workspace-root.mjs";
import { readConnectors } from "../../payload/core/lib/compiler/settings/connectors.mjs";
import {
  hasFailure,
  runWorkspaceChecks,
} from "../../payload/core/lib/doctor/index.mjs";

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
    for (const folder of versionFolders(dir)) assertEnginePermissions(folder);
    add(
      "engine-permissions",
      "ok",
      "engine and versions owned by you, not group or world writable",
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

function checkLock(add, ws, dir) {
  try {
    const lock = readLock(ws, { key: dir === null ? null : readLockKey(dir) });
    const present = existsSync(join(ws, LOCK_REL));
    add(
      "lock-signature",
      "ok",
      present
        ? "install record signed by this engine's key"
        : "no install record yet",
    );
    return lock;
  } catch (error) {
    const known = ["LOCK_UNTRUSTED", "LOCK_KEY_INVALID", "LOCK_SYMLINK"];
    if (!known.includes(error.code)) throw error;
    add("lock-signature", "fail", `${error.message} [${error.code}]`);
    return emptyLock();
  }
}

function realOrNull(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function checkCore(add, ws, engine, lock) {
  const abs = join(ws, CORE_REL);
  const expected = join(engine.dir, "current", "payload", "core");
  const stat = lstatSync(abs, { throwIfNoEntry: false });
  if (stat === undefined) {
    add("core", "fail", `${CORE_REL} is missing; run mca init`);
    return;
  }
  const recorded = lock.entries.find((entry) => entry.path === CORE_REL);
  const genuine = stat.isSymbolicLink()
    ? realOrNull(abs) === realOrNull(expected)
    : stat.isDirectory() &&
      (matchesPayload(abs, expected) ||
        (recorded?.mode === "copied" && copyIsClean(abs, recorded, expected)));
  if (genuine) {
    add("core", "ok", `${CORE_REL} is this engine's core`);
    return;
  }
  add(
    "core",
    "fail",
    `${CORE_REL} is not this engine's core and hooks would run it; remove it and run mca init --force`,
  );
}

function checkHookTrust(add, ws, homedir) {
  const core = join(ws, CORE_REL);
  const engineDirs = trustedEngineDirs({ env: {}, homedir, coreDir: core });
  if (isTrustedWorkspace(ws, { coreDir: core, engineDirs })) return;
  add(
    "hook-trust",
    "warn",
    "hooks run guard-only here; set MCA_ENGINE_HOME in your harness's environment",
  );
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
  const lock = checkLock(add, ws, engine ? engine.dir : null);
  const root = engine ? join(engine.dir, "current", "payload") : null;
  if (engine) {
    const registered = listWorkspaces({ engineHome: engine.dir, homedir });
    add(
      "registry",
      registered.includes(ws) ? "ok" : "warn",
      registered.includes(ws)
        ? "registered with the engine"
        : "not registered; run mca init",
    );
    if (registered.includes(ws)) checkHookTrust(add, ws, homedir);
  }
  if (engine) checkCore(add, ws, engine, lock);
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
  if (root) {
    checks.push(
      ...runWorkspaceChecks({
        ws,
        kit: effectiveKit(ws, root),
        lock,
        homedir,
        currentVersion: engine.id,
      }),
    );
  }
  for (const owned of lock.thirdParty) {
    if (!existsSync(join(ws, ".agents", "skills", owned.name, "SKILL.md")))
      add(
        "third-party",
        "warn",
        `${owned.name} is recorded but its files are missing`,
      );
  }
  return { ok: !hasFailure(checks), checks };
}

export function runStatus({ workspace, engineHome, homedir }) {
  const ws = realpathSync(workspace);
  let lock = emptyLock();
  const status = {
    workspace: ws,
    engine: null,
    version: null,
    installed: null,
  };
  try {
    const dir = requireEngine({ engineHome, homedir });
    status.engine = dir;
    status.version = currentVersion(dir);
    lock = readLock(ws, { key: readLockKey(dir) });
    status.installed = lock.engineVersion;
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
