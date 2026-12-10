import { homedir as osHomedir } from "node:os";
import { InstallerError, isInside } from "./confine.mjs";
import {
  currentVersion,
  installVersion,
  isLocalCheckout,
  listWorkspaces,
  requireEngine,
  rollback as rollbackEngine,
  snapshotPackage,
  versionId,
  vouchedHashes,
} from "./engine.mjs";
import { convergeBase, openSession, writeLock } from "./apply.mjs";
import { effectiveKit, isValidWorkspace } from "./manifest.mjs";
import { detectStacks, pendingOffers } from "./skills.mjs";
import { findChildRepos } from "./detect.mjs";
import { isSealed } from "./surface.mjs";
import { plainSteps } from "./steps.mjs";
import { canonicalPath } from "../../payload/core/lib/canonical-path.mjs";

const NOTE_LABEL = {
  default: "New default skill",
  stack: "New skill for your stack",
};

function noteMissingSkills(session) {
  try {
    const kit = effectiveKit(session.ws, session.payloadRoot);
    for (const entry of pendingOffers({
      payloadRoot: session.payloadRoot,
      kit,
      manifest: session.manifest,
      trusted: isSealed(session.ws, session.manifest.inputs),
      stacks: detectStacks(session.ws, findChildRepos(session.ws)),
    })) {
      session.report.notice(
        `${NOTE_LABEL[entry.kind]} ${entry.name}; run mca update there`,
      );
    }
  } catch (error) {
    if (!(error instanceof InstallerError)) throw error;
  }
}

function syncWorkspace({
  path,
  engineDir,
  homedir,
  now,
  vouched,
  noteDefaults,
}) {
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
    if (noteDefaults(path)) noteMissingSkills(session);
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

async function syncStep(steps, args) {
  const { path } = args;
  try {
    return await steps.step(`Syncing ${path}`, () => {
      const synced = syncWorkspace(args);
      if (synced.status === "error")
        throw Object.assign(new Error(synced.reason), { synced });
      return synced;
    });
  } catch (error) {
    if (error.synced === undefined) throw error;
    return error.synced;
  }
}

function registeredCount(engineHome, homedir) {
  try {
    return listWorkspaces({ engineHome, homedir }).length;
  } catch {
    return 0;
  }
}

export async function runUpgrade({
  engineHome,
  packageRoot,
  homedir = osHomedir(),
  now = Date.now,
  rollback = false,
  expect,
  steps = plainSteps,
  noteDefaults = () => true,
}) {
  let result;
  const expected = registeredCount(engineHome, homedir);
  steps.add(expected);
  if (rollback) {
    const moved = await steps.step(`Switching the engine to ${expect}`, () =>
      rollbackEngine({
        engineHome,
        homedir,
        expect,
        packageRoot,
      }),
    );
    result = {
      engine: moved.engine,
      from: moved.from,
      to: moved.to,
      upToDate: false,
      fromEngineCopy: false,
      rotated: null,
    };
  } else {
    const target = versionId(snapshotPackage(packageRoot), {
      local: isLocalCheckout(packageRoot),
    });
    const installed = await steps.step(
      `Switching the engine to ${target}`,
      () =>
        installVersion({
          engineHome,
          packageRoot,
          homedir,
          now,
        }),
    );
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
  const paths = listWorkspaces({ engineHome: engineDir, homedir });
  steps.add(paths.length - expected);
  result.workspaces = [];
  for (const path of paths) {
    result.workspaces.push(
      await syncStep(steps, {
        path,
        engineDir,
        homedir,
        now,
        vouched,
        noteDefaults,
      }),
    );
  }
  return result;
}
