import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { assertEnginePermissions } from "./confine.mjs";
import { detectHarnesses, findGitRoot } from "./detect.mjs";
import {
  currentVersion,
  listWorkspaces,
  requireEngine,
  verifyVersion,
} from "./engine.mjs";
import { effectiveKit, readLock } from "./manifest.mjs";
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
