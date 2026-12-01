import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  rmSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pruneEmpty } from "./apply.mjs";
import { InstallerError, isInside } from "./confine.mjs";
import {
  listWorkspaces,
  requireEngine,
  unregisterWorkspace,
  withLock,
} from "./engine.mjs";
import { releaseDocument } from "./config.mjs";
import { isEmptyObject, parseJsonObject, renderJson } from "./json-merge.mjs";
import { treeHash } from "./links.mjs";
import {
  BLOCK_FILES,
  KIT_REL,
  LOCK_REL,
  isValidWorkspace,
  sha256,
} from "./manifest.mjs";
import { extractBlock, restoreMarkdown } from "./md-block.mjs";
import { removeInstalled } from "./skills.mjs";

const KEPT_FOLDERS = ["overlay", "memory", "state"];

function isKitLink(session, abs) {
  let stat;
  try {
    stat = lstatSync(abs);
  } catch {
    return false;
  }
  if (!stat.isSymbolicLink()) return false;
  const target = resolve(dirname(abs), readlinkSync(abs));
  return (
    isInside(target, session.engineRoot) ||
    isInside(target, join(session.ws, ".agents", "skills"))
  );
}

function dropEntry(session, entry, action, detail) {
  session.confinement.remove(entry.path);
  session.report.change(action, entry.path, detail);
  pruneEmpty(session, entry.path);
}

function readBackup(session, entry) {
  if (!entry.backup) return null;
  const abs = join(session.ws, entry.backup);
  return existsSync(abs) ? readFileSync(abs) : null;
}

function uninstallMarkdown(session, entry) {
  const abs = join(session.ws, entry.path);
  if (!existsSync(abs)) return true;
  const text = readFileSync(abs, "utf8");
  let block;
  try {
    block = extractBlock(text);
  } catch (error) {
    session.report.skip(entry.path, `${error.message}; kept`);
    return false;
  }
  if (block === null) return true;
  const backup = readBackup(session, entry);
  const restored = restoreMarkdown({
    current: text,
    backup: backup === null ? null : backup.toString("utf8"),
  });
  if (entry.mode === "created" && restored.trim() === "") {
    dropEntry(session, entry, "remove", "managed block only");
    return true;
  }
  session.confinement.writeFile(entry.path, restored);
  session.report.change("restore", entry.path, "managed block removed");
  return true;
}

function uninstallJson(session, entry) {
  const abs = join(session.ws, entry.path);
  if (!existsSync(abs)) return true;
  const text = readFileSync(abs);
  const backup = readBackup(session, entry);
  if (backup !== null && sha256(text) === entry.sha256) {
    session.confinement.writeFile(entry.path, backup);
    session.report.change("restore", entry.path, "original bytes");
    return true;
  }
  const parsed = parseJsonObject(text.toString("utf8"));
  if (!parsed.ok) {
    session.report.skip(entry.path, `${parsed.reason}; kept`);
    return false;
  }
  const value = releaseDocument(parsed.value, entry.path, entry);
  if (entry.mode === "created" && isEmptyObject(value)) {
    dropEntry(session, entry, "remove", "kit entries removed, nothing left");
    return true;
  }
  session.confinement.writeFile(entry.path, renderJson(value));
  session.report.change("restore", entry.path, "kit keys removed");
  return true;
}

function uninstallEntry(session, entry, force) {
  const abs = join(session.ws, entry.path);
  if (entry.mode === "linked") {
    if (isKitLink(session, abs)) dropEntry(session, entry, "unlink");
    else if (existsSync(abs) || lstatSync(abs, { throwIfNoEntry: false })) {
      session.report.skip(entry.path, "not a kit link; kept");
    }
    return true;
  }
  if (entry.mode === "copied") {
    if (!existsSync(abs)) return true;
    if (!force && treeHash(abs) !== entry.sha256) {
      session.report.skip(entry.path, "edited copy, kept (use --force)");
      return false;
    }
    dropEntry(session, entry, "remove", "copy");
    return true;
  }
  if (BLOCK_FILES.includes(entry.path))
    return uninstallMarkdown(session, entry);
  if (entry.mode === "merged" || entry.keys !== null) {
    return uninstallJson(session, entry);
  }
  if (!existsSync(abs)) return true;
  const current = sha256(readFileSync(abs));
  if (!force && current !== entry.sha256) {
    session.report.skip(entry.path, "edited, kept (use --force)");
    return false;
  }
  dropEntry(session, entry, "remove");
  return true;
}

export function uninstallWorkspace(session, { force = false, purge = false }) {
  const { ws, manifest, confinement, report } = session;
  if (!existsSync(join(ws, KIT_REL)) && manifest.list().length === 0) {
    throw new InstallerError(
      "NOT_INSTALLED",
      `${ws} has no kit install to remove`,
    );
  }
  let clean = true;
  for (const entry of manifest.list().toReversed()) {
    if (!uninstallEntry(session, entry, force)) clean = false;
  }
  for (const owned of manifest.thirdPartyList()) {
    removeInstalled(session, owned);
    pruneEmpty(session, `.agents/skills/${owned.name}/x`);
    pruneEmpty(session, `.claude/skills/${owned.name}`);
  }
  for (const folder of [".agents/.upgrade", LOCK_REL]) {
    if (existsSync(join(ws, folder))) confinement.remove(folder);
  }
  if (clean && existsSync(join(ws, ".agents", ".backup"))) {
    confinement.remove(".agents/.backup");
  }
  if (purge) {
    for (const name of [...KEPT_FOLDERS, "kit.json"]) {
      const rel = `.agents/${name}`;
      if (existsSync(join(ws, rel))) {
        confinement.remove(rel);
        report.change("purge", rel);
      }
    }
  }
  pruneEmpty(session, ".agents/x");
  return { clean };
}

export function unregister(session) {
  try {
    unregisterWorkspace({
      workspacePath: session.ws,
      engineHome: session.engineDir,
      homedir: session.homedir,
    });
  } catch (error) {
    if (error.code !== "ENGINE_MISSING") throw error;
  }
}

export function removeEngine({ engineHome, homedir }) {
  const dir = requireEngine({ engineHome, homedir });
  return withLock(dir, () => {
    const remaining = listWorkspaces({ engineHome: dir, homedir }).filter(
      (path) => isValidWorkspace(path, dir),
    );
    if (remaining.length > 0) {
      throw new InstallerError(
        "ENGINE_IN_USE",
        `Workspaces still use this engine: ${remaining.join(", ")}`,
      );
    }
    rmSync(dir, { recursive: true, force: true });
    return { engine: dir };
  });
}
