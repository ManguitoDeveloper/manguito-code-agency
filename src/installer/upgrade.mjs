import { homedir as osHomedir } from "node:os";
import { InstallerError, isInside } from "./confine.mjs";
import {
  currentVersion,
  installVersion,
  listWorkspaces,
  requireEngine,
  rollback as rollbackEngine,
  vouchedHashes,
} from "./engine.mjs";
import { convergeBase, openSession, writeLock } from "./apply.mjs";
import { isValidWorkspace } from "./manifest.mjs";
import { canonicalPath } from "../../payload/core/lib/canonical-path.mjs";

function syncWorkspace({ path, engineDir, homedir, now, vouched }) {
  if (!isValidWorkspace(path, engineDir)) {
    return {
      path,
      status: "invalid",
      reason: "no .agents/kit.json pointing at this engine",
    };
  }
  try {
    const session = openSession({
      workspace: path,
      engineDir,
      homedir,
      now,
      vouched,
    });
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
    const moved = rollbackEngine({
      engineHome,
      homedir,
      expect,
      packageRoot,
    });
    result = {
      engine: moved.engine,
      from: moved.from,
      to: moved.to,
      upToDate: false,
      fromEngineCopy: false,
      rotated: null,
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
      fromEngineCopy: isInside(canonicalPath(packageRoot), installed.engine),
      rotated: installed.rotated,
    };
  }
  const engineDir = requireEngine({ engineHome: result.engine, homedir });
  if (currentVersion(engineDir) !== result.to) {
    throw new InstallerError(
      "VERSION_MISSING",
      "The engine did not switch to the expected version",
    );
  }
  const vouched = vouchedHashes(packageRoot);
  result.workspaces = listWorkspaces({ engineHome: engineDir, homedir }).map(
    (path) => syncWorkspace({ path, engineDir, homedir, now, vouched }),
  );
  return result;
}
