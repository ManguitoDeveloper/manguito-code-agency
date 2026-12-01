import {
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

export function hooksDir(env = process.env) {
  return env.AGENCY_HOOKS_DIR || join(tmpdir(), "agency-hooks");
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
  writeFileSync(temp, text);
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
  const dir = hooksDir(env);
  const id = safeId(session);
  const fresh = [
    ...new Set(
      warnings
        .map((warning) => String(warning).trim())
        .filter((warning) => warning !== ""),
    ),
  ];
  if (fresh.length === 0) return;
  mkdirSync(dir, { recursive: true });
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
  const dir = hooksDir(env);
  const id = safeId(session);
  const warnings = [];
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
  return readJson(
    join(hooksDir(env), `${safeId(session)}.${name}${STATE_SUFFIX}`),
  );
}

export function writeState(session, name, value, env = process.env) {
  const dir = hooksDir(env);
  mkdirSync(dir, { recursive: true });
  writeAtomic(
    join(dir, `${safeId(session)}.${name}${STATE_SUFFIX}`),
    JSON.stringify(value),
  );
}
