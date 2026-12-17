import { spawnCommandSync } from "../spawn-command.mjs";

export const MIN_EXEC_FORM_VERSION = "2.1.139";
export const MIN_ON_FAILURE_VERSION = "2.1.295";

const KIT_SCRIPT = "/.agents/core/bin/agency.mjs";
const VERSION = /(\d+)\.(\d+)\.(\d+)/;
const PROBE_TIMEOUT_MS = 3000;

export function parseVersion(text) {
  const match = VERSION.exec(text);
  return match === null ? null : `${match[1]}.${match[2]}.${match[3]}`;
}

export function isOlder(version, minimum) {
  const left = version.split(".").map(Number);
  const right = minimum.split(".").map(Number);
  for (let i = 0; i < right.length; i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i];
  }
  return false;
}

export function supportsOnFailure(version) {
  return (
    typeof version === "string" && !isOlder(version, MIN_ON_FAILURE_VERSION)
  );
}

export function detectClaudeVersion({ pathEnv } = {}) {
  const env =
    pathEnv === undefined ? process.env : { ...process.env, PATH: pathEnv };
  try {
    const run = spawnCommandSync("claude", ["--version"], {
      encoding: "utf8",
      env,
      timeout: PROBE_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return run.status === 0 ? parseVersion(run.stdout ?? "") : null;
  } catch {
    return null;
  }
}

export function checkClaudeVersion(add, version) {
  if (version === null) {
    add(
      "claude-version",
      "ok",
      `Claude Code version not detected; the hooks use exec form and need ${MIN_EXEC_FORM_VERSION} or newer`,
    );
  } else if (isOlder(version, MIN_EXEC_FORM_VERSION)) {
    add(
      "claude-version",
      "warn",
      `Claude Code ${version} is older than ${MIN_EXEC_FORM_VERSION}; the hooks use exec form and will not run (the guard is off) until you update Claude Code`,
    );
  } else {
    add(
      "claude-version",
      "ok",
      `Claude Code ${version} supports exec-form hooks`,
    );
  }
}

function guardBlocksOnFailure(settings) {
  const groups = settings?.hooks?.PreToolUse;
  if (!Array.isArray(groups)) return false;
  return groups.some(
    (group) =>
      Array.isArray(group?.hooks) &&
      group.hooks.some(
        (hook) =>
          hook?.args?.[0]?.endsWith(KIT_SCRIPT) === true &&
          hook.onFailure === "block",
      ),
  );
}

export function checkGuardTimeout(add, version, settings) {
  if (version === null || settings === undefined) return;
  if (!supportsOnFailure(version)) {
    add(
      "guard-timeout",
      "ok",
      `Claude Code ${version} is older than ${MIN_ON_FAILURE_VERSION}; if the guard times out the call continues (update Claude Code to fail closed)`,
    );
  } else if (guardBlocksOnFailure(settings)) {
    add("guard-timeout", "ok", "a guard timeout or failure blocks the call");
  } else {
    add(
      "guard-timeout",
      "warn",
      'the guard hook has no onFailure "block", so a guard timeout lets the call continue; run mca update',
    );
  }
}
