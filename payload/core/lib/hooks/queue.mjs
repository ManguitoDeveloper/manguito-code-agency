import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const STALE_MS = 24 * 60 * 60 * 1000;
const WARNING_SUFFIX = ".warn";
const STATE_SUFFIX = ".state.json";
const CLAIM_SUFFIX = ".claimed";

function currentUid() {
  return process.getuid?.();
}

export function hooksDir(
  env = process.env,
  { platform = process.platform, tmp = tmpdir(), uid = currentUid() } = {},
) {
  if (env.AGENCY_HOOKS_DIR) return env.AGENCY_HOOKS_DIR;
  if (platform === "win32") return join(tmp, "agency-hooks");
  const name = uid === undefined ? "agency-hooks" : `agency-hooks-${uid}`;
  return join(env.TMPDIR || tmp, name);
}

export function isPrivateDir(dir, { uid = currentUid() } = {}) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return false;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
  if (uid === undefined) return true;
  return stat.uid === uid && (stat.mode & 0o077) === 0;
}

export function ensureHooksDir(env = process.env, { uid } = {}) {
  const dir = hooksDir(env);
  try {
    if (env.AGENCY_HOOKS_DIR) {
      mkdirSync(dir, { recursive: true });
      return dir;
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    return null;
  }
  return isPrivateDir(dir, { uid }) ? dir : null;
}

export function safeId(id) {
  const cleaned = String(id ?? "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 128);
  return cleaned === "" || cleaned === "." || cleaned === ".."
    ? "default"
    : cleaned;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeAtomic(path, text) {
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}

function listFiles(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export function pruneStale(dir, now = Date.now()) {
  for (const name of listFiles(dir)) {
    const owned =
      name.endsWith(WARNING_SUFFIX) ||
      name.endsWith(STATE_SUFFIX) ||
      name.endsWith(CLAIM_SUFFIX);
    if (!owned) continue;
    try {
      const path = join(dir, name);
      if (now - statSync(path).mtimeMs > STALE_MS) unlinkSync(path);
    } catch {
      continue;
    }
  }
}

export function enqueueWarnings(session, warnings, env = process.env) {
  const id = safeId(session);
  const fresh = [
    ...new Set(
      warnings
        .map((warning) => String(warning).trim())
        .filter((warning) => warning !== ""),
    ),
  ];
  if (fresh.length === 0) return;
  const dir = ensureHooksDir(env);
  if (dir === null) return;
  pruneStale(dir);
  const pending = new Set(readPending(dir, id).map((item) => item.text));
  let sequence = 0;
  for (const warning of fresh) {
    if (pending.has(warning)) continue;
    sequence += 1;
    const name = `${id}~${Date.now()}-${process.pid}-${sequence}${WARNING_SUFFIX}`;
    writeAtomic(join(dir, name), warning);
  }
}

function readPending(dir, id) {
  return listFiles(dir)
    .filter(
      (name) => name.startsWith(`${id}~`) && name.endsWith(WARNING_SUFFIX),
    )
    .sort()
    .flatMap((name) => {
      try {
        return [{ name, text: readFileSync(join(dir, name), "utf8") }];
      } catch {
        return [];
      }
    });
}

export function drainWarnings(session, env = process.env) {
  const dir = ensureHooksDir(env);
  const id = safeId(session);
  const warnings = [];
  if (dir === null) return warnings;
  for (const name of listFiles(dir)
    .filter(
      (entry) => entry.startsWith(`${id}~`) && entry.endsWith(WARNING_SUFFIX),
    )
    .sort()) {
    const claimed = join(dir, `${name}.${process.pid}${CLAIM_SUFFIX}`);
    try {
      renameSync(join(dir, name), claimed);
      warnings.push(readFileSync(claimed, "utf8"));
      unlinkSync(claimed);
    } catch {
      continue;
    }
  }
  return warnings;
}

export function readState(session, name, env = process.env) {
  const dir = ensureHooksDir(env);
  if (dir === null) return null;
  return readJson(join(dir, `${safeId(session)}.${name}${STATE_SUFFIX}`));
}

export function writeState(session, name, value, env = process.env) {
  const dir = ensureHooksDir(env);
  if (dir === null) return;
  writeAtomic(
    join(dir, `${safeId(session)}.${name}${STATE_SUFFIX}`),
    JSON.stringify(value),
  );
}
