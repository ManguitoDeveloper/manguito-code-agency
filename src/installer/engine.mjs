import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir as osHomedir, hostname } from "node:os";
import {
  dirname,
  isAbsolute,
  join,
  parse,
  posix,
  resolve,
  sep,
} from "node:path";
import {
  assertEnginePermissions,
  InstallerError,
  isInside,
  realpathDeep,
} from "./confine.mjs";
import { findGitRoot } from "./detect.mjs";

export const ENGINE_KIT = "manguito-code-agency";
export const ENGINE_SCHEMA = 1;
export const KEEP_VERSIONS = 3;
export const DEFAULT_ENGINE_SEGMENTS = [
  "Documents",
  "Projects",
  ".manguito-code-agency",
];

const HARNESS_HOME_FOLDERS = [".claude", ".gemini", ".codex"];
const SKIPPED_NAMES = new Set(["node_modules", ".git", ".DS_Store"]);
const ALWAYS_INCLUDED = /^(README|LICENSE|LICENCE)(\..*)?$/i;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;
const UNSUPPORTED_FILES_ENTRY = /[*?!{}[\]]/;

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function byName(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function randomSuffix() {
  return `${process.pid}-${randomBytes(4).toString("hex")}`;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function readJson(file, code) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") throw error;
    throw new InstallerError(code, `Cannot read ${file}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new InstallerError(code, `Invalid JSON in ${file}`);
  }
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.tmp-${randomSuffix()}`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
}

export function resolveEngineHome({
  engine,
  env = process.env,
  homedir = osHomedir(),
  cwd = process.cwd(),
} = {}) {
  if (engine) return { path: resolve(cwd, engine), source: "flag" };
  if (env.MCA_ENGINE_HOME)
    return { path: resolve(cwd, env.MCA_ENGINE_HOME), source: "env" };
  const path = join(homedir, ...DEFAULT_ENGINE_SEGMENTS);
  if (!isDirectory(dirname(path))) {
    throw new InstallerError(
      "ENGINE_DEFAULT_PARENT_MISSING",
      `The default engine parent folder ${dirname(path)} does not exist. Pass --engine <dir> or set MCA_ENGINE_HOME.`,
    );
  }
  return { path, source: "default" };
}

export function assertSafeEngineDir(
  engineHome,
  { homedir = osHomedir(), workspace } = {},
) {
  if (typeof engineHome !== "string" || !isAbsolute(engineHome)) {
    throw new InstallerError(
      "ENGINE_PATH_RELATIVE",
      "The engine path must be absolute",
    );
  }
  const target = realpathDeep(engineHome);
  const home = realpathDeep(homedir);
  if (target === parse(target).root) {
    throw new InstallerError(
      "ENGINE_IS_ROOT",
      "Refusing to use the filesystem root as the engine",
    );
  }
  if (target === home) {
    throw new InstallerError(
      "ENGINE_IS_HOME",
      "Refusing to use the home folder itself as the engine",
    );
  }
  if (isInside(home, target)) {
    throw new InstallerError(
      "ENGINE_CONTAINS_HOME",
      "Refusing an engine path that contains the home folder",
    );
  }
  if (HARNESS_HOME_FOLDERS.some((name) => isInside(target, join(home, name)))) {
    throw new InstallerError(
      "ENGINE_IN_HARNESS_HOME",
      "Refusing an engine path inside a harness config folder",
    );
  }
  const gitRoot = findGitRoot(target);
  if (gitRoot !== null) {
    throw new InstallerError(
      "ENGINE_IN_GIT",
      `Refusing an engine path inside the git work tree ${gitRoot}`,
    );
  }
  if (workspace !== undefined) {
    const workspaceReal = realpathDeep(workspace);
    if (isInside(target, workspaceReal) || isInside(workspaceReal, target)) {
      throw new InstallerError(
        "ENGINE_OVERLAPS_WORKSPACE",
        "The engine and the workspace must not contain each other",
      );
    }
  }
  if (existsSync(target)) {
    if (!isDirectory(target)) {
      throw new InstallerError(
        "ENGINE_NOT_DIRECTORY",
        `Engine path is not a directory: ${target}`,
      );
    }
    if (
      readdirSync(target).length > 0 &&
      !existsSync(join(target, "engine.json"))
    ) {
      throw new InstallerError(
        "ENGINE_NOT_EMPTY",
        `Refusing a non-empty directory without engine.json: ${target}`,
      );
    }
  }
  return target;
}

function readEngineMarker(dir) {
  const marker = readJson(join(dir, "engine.json"), "ENGINE_MARKER_INVALID");
  if (marker.kit !== ENGINE_KIT) {
    throw new InstallerError(
      "ENGINE_MARKER_INVALID",
      `engine.json in ${dir} is not a ${ENGINE_KIT} marker`,
    );
  }
  if (
    !Number.isInteger(marker.engineSchema) ||
    marker.engineSchema > ENGINE_SCHEMA
  ) {
    throw new InstallerError(
      "ENGINE_SCHEMA_NEWER",
      `The engine in ${dir} uses a newer schema than this kit understands`,
    );
  }
  return marker;
}

export function prepareEngine({
  engineHome,
  homedir = osHomedir(),
  workspace,
}) {
  const target = assertSafeEngineDir(engineHome, { homedir, workspace });
  if (!existsSync(target)) {
    if (!isDirectory(dirname(target))) {
      throw new InstallerError(
        "ENGINE_PARENT_MISSING",
        `The parent folder ${dirname(target)} does not exist; the installer never creates it`,
      );
    }
    mkdirSync(target, { mode: 0o700 });
  }
  const dir = realpathSync(target);
  assertEnginePermissions(dir);
  if (existsSync(join(dir, "engine.json"))) {
    readEngineMarker(dir);
  } else {
    writeJsonAtomic(join(dir, "engine.json"), {
      kit: ENGINE_KIT,
      engineSchema: ENGINE_SCHEMA,
    });
  }
  mkdirSync(join(dir, "versions"), { recursive: true });
  return dir;
}

export function requireEngine({
  engineHome,
  homedir = osHomedir(),
  workspace,
}) {
  const target = assertSafeEngineDir(engineHome, { homedir, workspace });
  if (!existsSync(join(target, "engine.json"))) {
    throw new InstallerError(
      "ENGINE_MISSING",
      `No engine installed at ${target}`,
    );
  }
  const dir = realpathSync(target);
  assertEnginePermissions(dir);
  readEngineMarker(dir);
  return dir;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function parseLock(content) {
  try {
    const value = JSON.parse(content);
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function lockIsStale(file, content, { staleMs, now, isAlive }) {
  const info = parseLock(content);
  let createdAt = info?.createdAt;
  if (!Number.isFinite(createdAt)) {
    try {
      createdAt = statSync(file).mtimeMs;
    } catch {
      return false;
    }
  }
  if (now() - createdAt > staleMs) return true;
  return (
    info !== null &&
    info.host === hostname() &&
    Number.isInteger(info.pid) &&
    !isAlive(info.pid)
  );
}

function breakStaleLock(file, options) {
  let content;
  try {
    content = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
  if (!lockIsStale(file, content, options)) return false;
  const moved = `${file}.stale-${randomSuffix()}`;
  try {
    renameSync(file, moved);
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
  if (readFileSync(moved, "utf8") !== content) {
    try {
      linkSync(moved, file);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  unlinkSync(moved);
  return true;
}

export function acquireLock(
  dir,
  {
    staleMs = 60_000,
    timeoutMs = 10_000,
    retryMs = 20,
    now = Date.now,
    isAlive = pidAlive,
  } = {},
) {
  const file = join(dir, ".lock");
  const token = randomBytes(8).toString("hex");
  const deadline = now() + timeoutMs;
  for (;;) {
    try {
      const fd = openSync(file, "wx", 0o600);
      writeSync(
        fd,
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          token,
          createdAt: now(),
        }),
      );
      closeSync(fd);
      return () => {
        let content;
        try {
          content = readFileSync(file, "utf8");
        } catch (error) {
          if (error.code === "ENOENT") return;
          throw error;
        }
        if (parseLock(content)?.token === token) unlinkSync(file);
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (breakStaleLock(file, { staleMs, now, isAlive })) continue;
    if (now() > deadline) {
      throw new InstallerError(
        "LOCK_TIMEOUT",
        `Timed out waiting for the engine lock ${file}`,
      );
    }
    sleep(retryMs);
  }
}

export function withLock(dir, fn, options) {
  const release = acquireLock(dir, options);
  try {
    return fn();
  } finally {
    release();
  }
}

function walk(root, relativeDir, onFile) {
  const entries = readdirSync(join(root, relativeDir), {
    withFileTypes: true,
  }).sort((a, b) => byName(a.name, b.name));
  for (const entry of entries) {
    if (SKIPPED_NAMES.has(entry.name)) continue;
    const rel = posix.join(relativeDir, entry.name);
    if (entry.isDirectory()) walk(root, rel, onFile);
    else if (entry.isFile()) onFile(rel);
  }
}

export function listPackageFiles(packageRoot) {
  const pkg = readJson(join(packageRoot, "package.json"), "PACKAGE_INVALID");
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
    throw new InstallerError(
      "PACKAGE_FILES_MISSING",
      "package.json has no files list",
    );
  }
  const found = new Set(["package.json"]);
  for (const entry of readdirSync(packageRoot, { withFileTypes: true })) {
    if (entry.isFile() && ALWAYS_INCLUDED.test(entry.name))
      found.add(entry.name);
  }
  for (const raw of pkg.files) {
    if (typeof raw !== "string" || UNSUPPORTED_FILES_ENTRY.test(raw)) {
      throw new InstallerError(
        "PACKAGE_FILES_UNSUPPORTED",
        `Unsupported package.json files entry: ${String(raw)}`,
      );
    }
    const entry = posix.normalize(raw.replace(/^\.\//, "")).replace(/\/$/, "");
    if (entry === "." || entry.startsWith("..") || isAbsolute(entry)) {
      throw new InstallerError(
        "PACKAGE_FILES_UNSUPPORTED",
        `Unsafe package.json files entry: ${raw}`,
      );
    }
    let stat;
    try {
      stat = lstatSync(join(packageRoot, entry));
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (stat.isDirectory()) walk(packageRoot, entry, (rel) => found.add(rel));
    else if (stat.isFile()) found.add(entry);
  }
  return [...found].sort(byName);
}

export function snapshotPackage(packageRoot) {
  const pkg = readJson(join(packageRoot, "package.json"), "PACKAGE_INVALID");
  if (typeof pkg.version !== "string" || !VERSION_PATTERN.test(pkg.version)) {
    throw new InstallerError(
      "INVALID_VERSION",
      `Invalid package version: ${String(pkg.version)}`,
    );
  }
  const entries = listPackageFiles(packageRoot).map((rel) => {
    const absolute = join(packageRoot, ...rel.split("/"));
    const buffer = readFileSync(absolute);
    return { rel, buffer, executable: (statSync(absolute).mode & 0o111) !== 0 };
  });
  const files = Object.fromEntries(
    entries.map((entry) => [entry.rel, sha256(entry.buffer)]),
  );
  return {
    version: pkg.version,
    entries,
    files,
    hash: sha256(JSON.stringify(files)),
  };
}

export function versionId(snapshot, { local }) {
  return local
    ? `${snapshot.version}+${snapshot.hash.slice(0, 8)}`
    : snapshot.version;
}

export function isLocalCheckout(packageRoot) {
  return existsSync(join(packageRoot, ".git"));
}

function versionsDir(dir) {
  return join(dir, "versions");
}

function assertVersionId(id) {
  if (
    typeof id !== "string" ||
    !VERSION_PATTERN.test(id) ||
    id.includes("..")
  ) {
    throw new InstallerError(
      "INVALID_VERSION",
      `Invalid version id: ${String(id)}`,
    );
  }
}

export function listVersions(dir) {
  const root = versionsDir(dir);
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => ({
      id: entry.name,
      mtimeMs: statSync(join(root, entry.name)).mtimeMs,
    }))
    .sort((a, b) => a.mtimeMs - b.mtimeMs || byName(a.id, b.id));
}

function readCurrentLink(dir) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return readlinkSync(join(dir, "current"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      if (error.code !== "EINVAL") throw error;
      if (attempt >= 5) return null;
      sleep(2);
    }
  }
}

export function currentVersion(dir) {
  const target = readCurrentLink(dir);
  if (target === null) return null;
  const id = posix.basename(target.split(sep).join("/"));
  return isDirectory(join(versionsDir(dir), id)) ? id : null;
}

export function flipCurrent(dir, id) {
  assertVersionId(id);
  if (!isDirectory(join(versionsDir(dir), id))) {
    throw new InstallerError(
      "VERSION_MISSING",
      `Version ${id} is not installed`,
    );
  }
  const temp = join(dir, `.current-${randomSuffix()}`);
  symlinkSync(posix.join("versions", id), temp);
  try {
    renameSync(temp, join(dir, "current"));
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export function pruneVersions(dir, { keep = KEEP_VERSIONS } = {}) {
  const current = currentVersion(dir);
  const ordered = listVersions(dir).map((version) => version.id);
  const kept = new Set(current === null ? [] : [current]);
  for (const id of ordered.toReversed()) {
    if (kept.size >= keep) break;
    kept.add(id);
  }
  const removed = ordered.filter((id) => !kept.has(id));
  for (const id of removed)
    rmSync(join(versionsDir(dir), id), { recursive: true, force: true });
  for (const entry of readdirSync(versionsDir(dir))) {
    if (entry.startsWith(".staging-"))
      rmSync(join(versionsDir(dir), entry), { recursive: true, force: true });
  }
  return removed;
}

function stageVersion(dir, id, snapshot) {
  const stage = join(versionsDir(dir), `.staging-${randomSuffix()}`);
  mkdirSync(stage);
  try {
    for (const entry of snapshot.entries) {
      const target = join(stage, ...entry.rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, entry.buffer);
      chmodSync(target, entry.executable ? 0o555 : 0o444);
    }
    const manifest = join(stage, "MANIFEST.json");
    writeFileSync(
      manifest,
      `${JSON.stringify({ schema: 1, version: id, files: snapshot.files }, null, 2)}\n`,
    );
    chmodSync(manifest, 0o444);
    return stage;
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

export function readManifest(dir, id) {
  const manifest = readJson(
    join(versionsDir(dir), id, "MANIFEST.json"),
    "MANIFEST_INVALID",
  );
  if (!Number.isInteger(manifest.schema) || manifest.schema > 1) {
    throw new InstallerError(
      "MANIFEST_SCHEMA_NEWER",
      `MANIFEST.json of ${id} uses a newer schema`,
    );
  }
  return manifest;
}

function manifestMatches(dir, id, snapshot) {
  try {
    return (
      JSON.stringify(readManifest(dir, id).files) ===
      JSON.stringify(snapshot.files)
    );
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof InstallerError)
      return false;
    throw error;
  }
}

export function verifyVersion(dir, id) {
  const manifest = readManifest(dir, id);
  const root = join(versionsDir(dir), id);
  const missing = [];
  const modified = [];
  for (const [rel, expected] of Object.entries(manifest.files)) {
    try {
      if (sha256(readFileSync(join(root, ...rel.split("/")))) !== expected)
        modified.push(rel);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missing.push(rel);
    }
  }
  const actual = [];
  walk(root, "", (rel) => actual.push(rel));
  const extra = actual.filter(
    (rel) => rel !== "MANIFEST.json" && !(rel in manifest.files),
  );
  return {
    missing,
    modified,
    extra,
    clean: missing.length + modified.length + extra.length === 0,
  };
}

function activate(dir, id, now) {
  const newest = listVersions(dir).reduce(
    (max, version) => Math.max(max, version.mtimeMs),
    0,
  );
  const stamp = Math.max(now(), newest + 1) / 1000;
  utimesSync(join(versionsDir(dir), id), stamp, stamp);
  flipCurrent(dir, id);
}

export function installVersion({
  engineHome,
  packageRoot,
  homedir = osHomedir(),
  workspace,
  local = isLocalCheckout(packageRoot),
  now = Date.now,
  lock,
}) {
  const dir = prepareEngine({ engineHome, homedir, workspace });
  const snapshot = snapshotPackage(packageRoot);
  const id = versionId(snapshot, { local });
  return withLock(
    dir,
    () => {
      const target = join(versionsDir(dir), id);
      const previous = currentVersion(dir);
      let reused = false;
      if (existsSync(target)) {
        if (!manifestMatches(dir, id, snapshot)) {
          throw new InstallerError(
            "VERSION_CONFLICT",
            `Version ${id} already exists with different content`,
          );
        }
        reused = true;
      } else {
        renameSync(stageVersion(dir, id, snapshot), target);
      }
      if (!(reused && previous === id)) activate(dir, id, now);
      const removed = pruneVersions(dir);
      return { engine: dir, id, previous, reused, removed };
    },
    lock,
  );
}

export function rollback({ engineHome, homedir = osHomedir(), lock }) {
  const dir = requireEngine({ engineHome, homedir });
  return withLock(
    dir,
    () => {
      const current = currentVersion(dir);
      const ordered = listVersions(dir).map((version) => version.id);
      const index = current === null ? -1 : ordered.indexOf(current);
      if (index <= 0) {
        throw new InstallerError(
          "NO_PREVIOUS_VERSION",
          "There is no older installed version to roll back to",
        );
      }
      const to = ordered[index - 1];
      flipCurrent(dir, to);
      return { engine: dir, from: current, to };
    },
    lock,
  );
}

export function readRegistry(dir) {
  let registry;
  try {
    registry = readJson(join(dir, "workspaces.json"), "REGISTRY_INVALID");
  } catch (error) {
    if (error.code === "ENOENT") return { schema: 1, workspaces: [] };
    throw error;
  }
  if (!Number.isInteger(registry.schema) || registry.schema > 1) {
    throw new InstallerError(
      "REGISTRY_SCHEMA_NEWER",
      "workspaces.json uses a newer schema than this kit understands",
    );
  }
  const valid =
    Array.isArray(registry.workspaces) &&
    registry.workspaces.every(
      (entry) => typeof entry?.path === "string" && isAbsolute(entry.path),
    );
  if (!valid)
    throw new InstallerError(
      "REGISTRY_INVALID",
      "workspaces.json has malformed entries",
    );
  return registry;
}

function updateRegistry({ engineHome, homedir = osHomedir(), lock }, change) {
  const dir = requireEngine({ engineHome, homedir });
  return withLock(
    dir,
    () => {
      const registry = readRegistry(dir);
      const paths = new Set(registry.workspaces.map((entry) => entry.path));
      const before = paths.size;
      change(paths);
      const changed = paths.size !== before;
      if (changed) {
        const workspaces = [...paths].sort(byName).map((path) => ({ path }));
        writeJsonAtomic(join(dir, "workspaces.json"), {
          ...registry,
          workspaces,
        });
      }
      return { engine: dir, changed };
    },
    lock,
  );
}

export function registerWorkspace({ workspacePath, ...options }) {
  const path = realpathSync(workspacePath);
  return updateRegistry(options, (paths) => paths.add(path));
}

export function unregisterWorkspace({ workspacePath, ...options }) {
  const path = realpathDeep(workspacePath);
  return updateRegistry(options, (paths) => paths.delete(path));
}

export function listWorkspaces({ engineHome, homedir = osHomedir() }) {
  const dir = requireEngine({ engineHome, homedir });
  return readRegistry(dir).workspaces.map((entry) => entry.path);
}
