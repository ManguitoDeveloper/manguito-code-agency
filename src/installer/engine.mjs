import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir as osHomedir } from "node:os";
import { fileURLToPath } from "node:url";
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
import { ensureLockKey, rotateLockKey } from "./lock-seal.mjs";
import { filesHash, readReleases } from "./vouch.mjs";
import {
  acquireLock as acquireSharedLock,
  LockError,
  sleep,
} from "../../payload/core/lib/lock.mjs";
import {
  DEFAULT_ENGINE_SEGMENTS,
  ENGINE_KIT,
} from "../../payload/core/lib/workspace-trust.mjs";

export const ENGINE_SCHEMA = 1;
export const KEEP_VERSIONS = 3;

const OWN_PACKAGE_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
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

export function assertRecordedEngineTrusted({ path, homedir = osHomedir() }) {
  const fallback = join(homedir, ...DEFAULT_ENGINE_SEGMENTS);
  const named = realpathDeep(path);
  const standard = realpathDeep(fallback);
  if (named === standard) return;
  const caseOnly = named.toLowerCase() === standard.toLowerCase();
  throw new InstallerError(
    "ENGINE_UNTRUSTED",
    caseOnly
      ? `${path}, named by .agents/kit.json, differs from the default engine ${standard} only by letter case; fix the casing there, or pass --engine <dir> or set MCA_ENGINE_HOME`
      : `${path}, named by .agents/kit.json, is not the default engine; pass --engine <dir> or set MCA_ENGINE_HOME to use it`,
  );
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

const DIR_MODE = 0o755;

function ensureSharedDir(path) {
  mkdirSync(path, { recursive: true, mode: DIR_MODE });
  const { mode } = statSync(path);
  if ((mode & 0o022) !== 0) chmodSync(path, mode & ~0o022);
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
  ensureSharedDir(join(dir, "versions"));
  ensureLockKey(dir);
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

export function acquireLock(dir, options) {
  try {
    return acquireSharedLock(dir, options);
  } catch (error) {
    if (error instanceof LockError) {
      throw new InstallerError(error.code, error.message);
    }
    throw error;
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
    hash: filesHash(files),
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

export function versionFolders(dir) {
  const root = versionsDir(dir);
  if (!existsSync(root)) return [];
  return [root, ...listVersions(dir).map((version) => join(root, version.id))];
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
  mkdirSync(stage, { mode: DIR_MODE });
  try {
    for (const entry of snapshot.entries) {
      const target = join(stage, ...entry.rel.split("/"));
      mkdirSync(dirname(target), { recursive: true, mode: DIR_MODE });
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
  const files = manifest.files;
  const sound =
    files !== null &&
    typeof files === "object" &&
    !Array.isArray(files) &&
    Object.entries(files).every(
      ([rel, digest]) =>
        typeof digest === "string" &&
        !isAbsolute(rel) &&
        rel.split("/").every((part) => part !== "" && part !== ".."),
    );
  if (!sound) {
    throw new InstallerError(
      "MANIFEST_INVALID",
      `MANIFEST.json of ${id} has a malformed file list`,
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

function isSharedOrWritable(path) {
  const { nlink, mode } = lstatSync(path);
  const writable = process.platform !== "win32" && (mode & 0o222) !== 0;
  return nlink > 1 || writable;
}

function walkVersion(root, relativeDir, onEntry) {
  const entries = readdirSync(join(root, relativeDir), {
    withFileTypes: true,
  }).sort((a, b) => byName(a.name, b.name));
  for (const entry of entries) {
    const rel = posix.join(relativeDir, entry.name);
    if (!entry.isDirectory() && !entry.isFile()) {
      onEntry(rel, "unsafe");
      continue;
    }
    if (SKIPPED_NAMES.has(entry.name)) continue;
    if (entry.isDirectory()) walkVersion(root, rel, onEntry);
    else onEntry(rel, isSharedOrWritable(join(root, rel)) ? "unsafe" : "file");
  }
}

export function verifyVersion(dir, id) {
  const manifest = readManifest(dir, id);
  const root = join(versionsDir(dir), id);
  const unsafe = [];
  const actual = [];
  if (lstatSync(root).isSymbolicLink()) unsafe.push(".");
  else {
    walkVersion(root, "", (rel, kind) =>
      (kind === "unsafe" ? unsafe : actual).push(rel),
    );
  }
  const missing = [];
  const modified = [];
  for (const [rel, expected] of Object.entries(manifest.files)) {
    if (unsafe.includes(rel)) continue;
    try {
      if (sha256(readFileSync(join(root, ...rel.split("/")))) !== expected)
        modified.push(rel);
    } catch (error) {
      if (error.code === "EISDIR") modified.push(rel);
      else if (error.code === "ENOENT") missing.push(rel);
      else throw error;
    }
  }
  const extra = actual.filter(
    (rel) => rel !== "MANIFEST.json" && !(rel in manifest.files),
  );
  return {
    missing,
    modified,
    extra,
    unsafe,
    clean:
      missing.length + modified.length + extra.length + unsafe.length === 0,
  };
}

export function describeDrift(drift) {
  return [
    ...drift.modified.map((rel) => `modified ${rel}`),
    ...drift.missing.map((rel) => `missing ${rel}`),
    ...drift.extra.map((rel) => `extra ${rel}`),
    ...drift.unsafe.map(
      (rel) => `link, special, shared or writable file ${rel}`,
    ),
  ];
}

export function assertVersionIntact(dir, id) {
  assertVersionId(id);
  let drift;
  try {
    drift = verifyVersion(dir, id);
  } catch (error) {
    const unreadable = ["ENOENT", "EACCES", "EPERM", "MANIFEST_INVALID"];
    if (unreadable.includes(error.code)) {
      throw new InstallerError(
        "VERSION_CONFLICT",
        `Version ${id} in ${dir} has no readable MANIFEST.json; remove the engine or that version and run mca init again`,
      );
    }
    throw error;
  }
  if (drift.clean) return;
  throw new InstallerError(
    "VERSION_CONFLICT",
    `Version ${id} in ${dir} differs from its MANIFEST.json (${describeDrift(drift).slice(0, 3).join(", ")}); refusing to run it. Remove that version and run mca init again`,
  );
}

export function assertCurrentIntact(dir) {
  const link = readCurrentLink(dir);
  const id = currentVersion(dir);
  if (link === null || id === null || link !== posix.join("versions", id)) {
    throw new InstallerError(
      "VERSION_CONFLICT",
      `The current link of ${dir} does not point at an installed version`,
    );
  }
  assertVersionIntact(dir, id);
  return id;
}

export function packageVersion(packageRoot = OWN_PACKAGE_ROOT) {
  return readJson(join(packageRoot, "package.json"), "PACKAGE_INVALID").version;
}

export function vouchedHashes(
  packageRoot = OWN_PACKAGE_ROOT,
  snapshot = snapshotPackage(packageRoot),
) {
  return new Set([snapshot.hash, ...Object.values(readReleases(packageRoot))]);
}

export function isVouched(dir, id, hashes) {
  try {
    assertVersionIntact(dir, id);
    return hashes.has(filesHash(readManifest(dir, id).files));
  } catch {
    return false;
  }
}

export function unvouchedVersions(dir, packageRoot = OWN_PACKAGE_ROOT) {
  const hashes = vouchedHashes(packageRoot);
  return listVersions(dir)
    .map((version) => version.id)
    .filter((id) => !isVouched(dir, id, hashes));
}

function installHashes(packageRoot, snapshot) {
  try {
    return vouchedHashes(packageRoot, snapshot);
  } catch (error) {
    if (error.code === "RELEASES_INVALID") return new Set([snapshot.hash]);
    throw error;
  }
}

function quarantineDir(dir) {
  return join(dir, "quarantine");
}

function clearedWorkspaces(dir) {
  try {
    return readRegistry(dir).workspaces.map((entry) => entry.path);
  } catch (error) {
    if (error instanceof InstallerError) return [];
    throw error;
  }
}

function rotateKey(dir, unvouched) {
  const workspaces = clearedWorkspaces(dir);
  rotateLockKey(dir);
  writeJsonAtomic(join(dir, "workspaces.json"), { schema: 1, workspaces: [] });
  return { versions: unvouched, workspaces };
}

function quarantine(dir, ids) {
  if (ids.length === 0) return;
  ensureSharedDir(quarantineDir(dir));
  for (const id of ids) {
    const target = join(quarantineDir(dir), id);
    rmSync(target, { recursive: true, force: true });
    try {
      renameSync(join(versionsDir(dir), id), target);
    } catch (error) {
      throw new InstallerError(
        "QUARANTINE_FAILED",
        `Cannot move version ${id} out of ${versionsDir(dir)} (${error.code}); remove it by hand and run again`,
      );
    }
  }
}

function pruneQuarantine(dir, { keep = KEEP_VERSIONS } = {}) {
  const root = quarantineDir(dir);
  if (!existsSync(root)) return;
  const ordered = readdirSync(root)
    .map((id) => ({ id, mtimeMs: lstatSync(join(root, id)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs || byName(b.id, a.id));
  for (const { id } of ordered.slice(keep)) {
    rmSync(join(root, id), { recursive: true, force: true });
  }
}

function unvouchedIds(dir, hashes) {
  return listVersions(dir)
    .map((version) => version.id)
    .filter((id) => !isVouched(dir, id, hashes));
}

export function previewRotation({
  engineHome,
  homedir = osHomedir(),
  packageRoot,
}) {
  let dir;
  try {
    dir = requireEngine({ engineHome, homedir });
  } catch (error) {
    if (error.code === "ENGINE_MISSING") return null;
    throw error;
  }
  const versions = unvouchedVersions(dir, packageRoot);
  if (versions.length === 0) return null;
  return { versions, workspaces: clearedWorkspaces(dir) };
}

function recordInstalled(dir, id) {
  const marker = readEngineMarker(dir);
  const known = Array.isArray(marker.installedVersions)
    ? marker.installedVersions
    : [];
  if (known.includes(id)) return;
  writeJsonAtomic(join(dir, "engine.json"), {
    ...marker,
    installedVersions: [...known, id].sort(byName),
  });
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
  vouched,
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
        assertVersionIntact(dir, id);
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
      const unvouched = unvouchedIds(
        dir,
        vouched ?? installHashes(packageRoot, snapshot),
      ).filter((other) => other !== id);
      const rotated = unvouched.length === 0 ? null : rotateKey(dir, unvouched);
      const linked = readCurrentLink(dir) === posix.join("versions", id);
      if (!(reused && linked)) activate(dir, id, now);
      quarantine(dir, unvouched);
      pruneQuarantine(dir);
      recordInstalled(dir, id);
      const removed = pruneVersions(dir);
      return { engine: dir, id, previous, reused, removed, rotated };
    },
    lock,
  );
}

function unvouchedError(id, verb) {
  return new InstallerError(
    "VERSION_UNVOUCHED",
    `Version ${id} is not one this release vouches for (its files are neither this release's own nor a release listed in releases.json); refusing to ${verb} it. Run mca init from the release you trust`,
  );
}

export function assertCurrentVouched(dir, hashes = vouchedHashes()) {
  const id = assertCurrentIntact(dir);
  if (!isVouched(dir, id, hashes)) throw unvouchedError(id, "run");
  return id;
}

function rollbackTarget(dir, packageRoot) {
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
  assertVersionIntact(dir, to);
  if (!isVouched(dir, to, vouchedHashes(packageRoot))) {
    throw unvouchedError(to, "switch to");
  }
  return { from: current, to };
}

export function previewRollback({
  engineHome,
  homedir = osHomedir(),
  packageRoot,
}) {
  const dir = requireEngine({ engineHome, homedir });
  return { engine: dir, ...rollbackTarget(dir, packageRoot) };
}

export function rollback({
  engineHome,
  homedir = osHomedir(),
  lock,
  expect,
  packageRoot,
}) {
  const dir = requireEngine({ engineHome, homedir });
  return withLock(
    dir,
    () => {
      const target = rollbackTarget(dir, packageRoot);
      if (expect !== undefined && target.to !== expect) {
        throw new InstallerError(
          "VERSION_CONFLICT",
          "The engine changed while waiting for confirmation; run the rollback again",
        );
      }
      flipCurrent(dir, target.to);
      return { engine: dir, ...target };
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
      const before = [...paths].sort(byName).join("\0");
      change(paths);
      const changed = [...paths].sort(byName).join("\0") !== before;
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
  return updateRegistry(options, (paths) => {
    for (const known of paths) {
      if (lstatSync(known, { throwIfNoEntry: false }) === undefined) {
        paths.delete(known);
      }
    }
    paths.add(path);
  });
}

export function unregisterWorkspace({ workspacePath, ...options }) {
  const path = realpathDeep(workspacePath);
  return updateRegistry(options, (paths) => paths.delete(path));
}

export function listWorkspaces({ engineHome, homedir = osHomedir() }) {
  const dir = requireEngine({ engineHome, homedir });
  return readRegistry(dir).workspaces.map((entry) => entry.path);
}
