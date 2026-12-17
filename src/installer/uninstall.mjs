import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { removeTree } from "../../payload/core/lib/fs-retry.mjs";
import {
  isGeneratedText,
  pruneEmpty,
  releaseKitSetting,
  writeLock,
} from "./apply.mjs";
import { moveAside } from "./backup.mjs";
import { InstallerError, isInside } from "./confine.mjs";
import {
  listWorkspaces,
  requireEngine,
  unregisterWorkspace,
  withLock,
} from "./engine.mjs";
import { releaseDocument } from "./config.mjs";
import {
  isEmptyObject,
  manualSnippet,
  parseJsonObject,
  renderJson,
} from "./json-merge.mjs";
import { copyIsClean, payloadSource } from "./links.mjs";
import {
  BLOCK_FILES,
  KIT_REL,
  LOCK_REL,
  isValidWorkspace,
  sha256,
} from "./manifest.mjs";
import { extractBlock, restoreMarkdown } from "./md-block.mjs";
import { skillRoot } from "./lock-guard.mjs";
import { removeInstalled } from "./skills.mjs";

const PURGED_FOLDERS = ["memory", "state"];
const KIT_MADE_PATHS = [".agents/core", ".agents/agents", ".agents/hooks.json"];

function hasManagedBlock(ws, file) {
  const abs = join(ws, file);
  if (!existsSync(abs)) return false;
  try {
    return extractBlock(readFileSync(abs, "utf8")) !== null;
  } catch {
    return true;
  }
}

function kitRemains(ws) {
  return (
    BLOCK_FILES.some((file) => hasManagedBlock(ws, file)) ||
    KIT_MADE_PATHS.some(
      (rel) =>
        lstatSync(join(ws, rel), { throwIfNoEntry: false }) !== undefined,
    )
  );
}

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

function locate(session, entry) {
  const leaf = entry.mode === "linked" ? "self" : "follow";
  return session.locked.check(entry.path, { leaf });
}

function attempt(session, path, run) {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof InstallerError)) throw error;
    session.report.skip(path, `${error.message} [${error.code}]; kept`, true);
    return false;
  }
}

function dropEntry(session, entry, action, detail) {
  session.locked.remove(entry.path);
  session.report.change(action, entry.path, detail);
  pruneEmpty(session, entry.path);
}

function readBackup(session, entry) {
  if (!entry.backup) return null;
  const abs = session.locked.check(entry.backup);
  return existsSync(abs) ? readFileSync(abs) : null;
}

function uninstallMarkdown(session, entry, abs) {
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
  session.locked.writeFile(entry.path, restored);
  session.report.change("restore", entry.path, "managed block removed");
  return true;
}

function sameDocument(backup, value) {
  try {
    return isDeepStrictEqual(JSON.parse(backup.toString("utf8")), value);
  } catch {
    return false;
  }
}

function restoredBytes(backup, value) {
  const raw = backup.toString("utf8");
  return renderJson(JSON.parse(raw)) === raw ? raw : renderJson(value);
}

function uninstallJson(session, entry, abs) {
  if (!existsSync(abs)) return true;
  const text = readFileSync(abs);
  const parsed = parseJsonObject(text.toString("utf8"));
  if (!parsed.ok) {
    session.report.skip(entry.path, `${parsed.reason}; kept`);
    return false;
  }
  const { value, manual } = releaseDocument(parsed.value, entry.path, entry);
  if (manual.length > 0) {
    session.report.snippet(entry.path, manualSnippet(manual));
  }
  const backup = readBackup(session, entry);
  if (
    backup !== null &&
    sha256(text) === entry.sha256 &&
    sameDocument(backup, value)
  ) {
    session.locked.writeFile(entry.path, restoredBytes(backup, value));
    session.report.change("restore", entry.path, "original content");
    return true;
  }
  if (entry.mode === "created" && isEmptyObject(value)) {
    dropEntry(session, entry, "remove", "kit entries removed, nothing left");
    return true;
  }
  session.locked.writeFile(entry.path, renderJson(value));
  session.report.change("restore", entry.path, "kit keys removed");
  return true;
}

function isRolePath(path) {
  return (
    path.startsWith(".claude/agents/") || path.startsWith(".agents/agents/")
  );
}

function uninstallEntry(session, entry, abs, force) {
  if (entry.mode === "linked") {
    if (isKitLink(session, abs)) dropEntry(session, entry, "unlink");
    else if (existsSync(abs) || lstatSync(abs, { throwIfNoEntry: false })) {
      session.report.skip(entry.path, "not a kit link; kept");
    }
    return true;
  }
  if (entry.mode === "copied") {
    if (!existsSync(abs)) return true;
    const source = payloadSource(session.engineRoot, entry.path);
    if (existsSync(source) && copyIsClean(abs, entry, source)) {
      dropEntry(session, entry, "remove", "copy");
    } else if (force) {
      moveAside(session, entry.path);
    } else {
      session.report.skip(entry.path, "edited copy, kept (use --force)");
      return false;
    }
    return true;
  }
  if (BLOCK_FILES.includes(entry.path))
    return uninstallMarkdown(session, entry, abs);
  if (entry.mode === "merged" || entry.keys !== null) {
    return uninstallJson(session, entry, abs);
  }
  if (!existsSync(abs)) return true;
  const bytes = readFileSync(abs);
  if (isRolePath(entry.path) && !isGeneratedText(bytes.toString("utf8"))) {
    session.report.skip(entry.path, "not generated by the kit; kept");
    return false;
  }
  if (sha256(bytes) !== entry.sha256) {
    if (!force) {
      session.report.skip(entry.path, "edited, kept (use --force)");
      return false;
    }
    moveAside(session, entry.path);
    pruneEmpty(session, entry.path);
    return true;
  }
  dropEntry(session, entry, "remove");
  return true;
}

export function uninstallWorkspace(session, { force = false, purge = false }) {
  const { ws, manifest, confinement, report } = session;
  const kitPresent = existsSync(join(ws, KIT_REL));
  if (kitPresent && !existsSync(join(ws, LOCK_REL))) {
    if (!kitRemains(ws)) return { clean: true, nothing: true };
    throw new InstallerError(
      "LOCK_MISSING",
      "no kit.lock.json; run `mca init` first so the kit can restore what it changed",
    );
  }
  if (!existsSync(join(ws, KIT_REL)) && manifest.list().length === 0) {
    throw new InstallerError(
      "NOT_INSTALLED",
      `${ws} has no kit install to remove`,
    );
  }
  const kept = [];
  for (const entry of manifest.list().toReversed()) {
    const done = attempt(session, entry.path, () =>
      uninstallEntry(session, entry, locate(session, entry), force),
    );
    if (!done) kept.push(entry.path);
  }
  attempt(session, KIT_REL, () => releaseKitSetting(session));
  for (const owned of manifest.thirdPartyList()) {
    const removed = attempt(session, skillRoot(owned.name), () =>
      removeInstalled(session, owned, { force }),
    );
    if (!removed) {
      kept.push(skillRoot(owned.name));
      continue;
    }
    pruneEmpty(session, `.agents/skills/${owned.name}/x`);
    pruneEmpty(session, `.claude/skills/${owned.name}`);
  }
  const clean = kept.length === 0;
  if (existsSync(join(ws, ".agents", ".upgrade"))) {
    confinement.remove(".agents/.upgrade");
  }
  if (clean) {
    for (const folder of [LOCK_REL, ".agents/.backup"]) {
      if (existsSync(join(ws, folder))) confinement.remove(folder);
    }
  } else {
    for (const entry of manifest.list()) {
      if (!kept.includes(entry.path)) manifest.remove(entry.path);
    }
    writeLock(session);
  }
  if (purge) {
    for (const name of PURGED_FOLDERS) {
      const rel = `.agents/${name}`;
      if (existsSync(join(ws, rel))) {
        confinement.remove(rel);
        report.change("purge", rel);
      }
    }
  }
  pruneEmpty(session, ".agents/x");
  return { clean, nothing: false };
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
    removeTree(dir);
    return { engine: dir };
  });
}
