import { realpathSync } from "node:fs";
import { homedir as osHomedir } from "node:os";
import { InstallerError, isInside } from "./confine.mjs";
import {
  currentVersion,
  installVersion,
  listWorkspaces,
  requireEngine,
  rollback as rollbackEngine,
} from "./engine.mjs";
import { convergeBase, openSession, writeLock } from "./apply.mjs";
import { isValidWorkspace } from "./manifest.mjs";

function syncWorkspace({ path, engineDir, homedir, now }) {
  if (!isValidWorkspace(path, engineDir)) {
    return {
      path,
      status: "invalid",
      reason: "no .agents/kit.json pointing at this engine",
    };
  }
  try {
    const session = openSession({ workspace: path, engineDir, homedir, now });
    convergeBase(session);
    writeLock(session);
    return { path, status: "synced", report: session.report };
  } catch (error) {
    return {
      path,
      status: "error",
      reason: error.code ? `${error.message} [${error.code}]` : error.message,
    };
  }
}

export function runUpgrade({
  engineHome,
  packageRoot,
  homedir = osHomedir(),
  now = Date.now,
  rollback = false,
  expect,
}) {
  let result;
  if (rollback) {
    const moved = rollbackEngine({ engineHome, homedir, expect });
    result = {
      engine: moved.engine,
      from: moved.from,
      to: moved.to,
      upToDate: false,
      fromEngineCopy: false,
    };
  } else {
    const installed = installVersion({
      engineHome,
      packageRoot,
      homedir,
      now,
    });
    result = {
      engine: installed.engine,
      from: installed.previous,
      to: installed.id,
      upToDate: installed.reused && installed.previous === installed.id,
      fromEngineCopy: isInside(realpathSync(packageRoot), installed.engine),
    };
  }
  const engineDir = requireEngine({ engineHome: result.engine, homedir });
  if (currentVersion(engineDir) !== result.to) {
    throw new InstallerError(
      "VERSION_MISSING",
      "The engine did not switch to the expected version",
    );
  }
  result.workspaces = listWorkspaces({ engineHome: engineDir, homedir }).map(
    (path) => syncWorkspace({ path, engineDir, homedir, now }),
  );
  return result;
}
