import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadKit } from "../compiler/kit.mjs";
import { resolveWorkspace } from "../compiler/workspace.mjs";
import { formatChecks, hasFailure, runWorkspaceChecks } from "./index.mjs";

export const usage = "agency.mjs doctor [--workspace <dir>]";

export function readLockFile(workspace) {
  try {
    const lock = JSON.parse(
      readFileSync(join(workspace, ".agents", "kit.lock.json"), "utf8"),
    );
    return {
      engineVersion: lock.engineVersion ?? null,
      entries: lock.entries ?? [],
    };
  } catch {
    return { engineVersion: null, entries: [] };
  }
}

function readCurrentVersion(engineDir) {
  try {
    return basename(readlinkSync(join(engineDir, "current")));
  } catch {
    return null;
  }
}

export function runDoctorCommand(argv, env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: { workspace: { type: "string" } },
  });
  const workspace = resolveWorkspace({
    workspace: values.workspace,
    cwd: process.cwd(),
  });
  const kit = loadKit(workspace);
  const home = kit.engine?.home;
  const engineDir =
    env.MCA_ENGINE_HOME || (home ? resolve(workspace, home) : "");
  const currentVersion = engineDir ? readCurrentVersion(engineDir) : null;
  const checks = [];
  if (currentVersion === null) {
    checks.push({
      id: "engine",
      status: "fail",
      message: `${engineDir || "engine home unknown"} has no current version`,
    });
  } else if (existsSync(engineDir)) {
    checks.push({
      id: "engine",
      status: "ok",
      message: `${engineDir} version ${currentVersion}`,
    });
  }
  checks.push(
    ...runWorkspaceChecks({
      ws: workspace,
      kit,
      lock: readLockFile(workspace),
      homedir: env.HOME || homedir(),
      currentVersion,
    }),
  );
  process.stdout.write(`${formatChecks(checks).join("\n")}\n`);
  return hasFailure(checks) ? 1 : 0;
}
