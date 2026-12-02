import { randomBytes } from "node:crypto";
import {
  closeSync,
  linkSync,
  openSync,
  readFileSync,
  statSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { isTransient, renameRetry, unlinkRetry } from "./fs-retry.mjs";

export class LockError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LockError";
    this.code = code;
  }
}

export function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function parseLock(content) {
  try {
    const value = JSON.parse(content);
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function lockIsStale(file, content, { staleMs, now, isAlive }) {
  const info = parseLock(content);
  let createdAt = info?.createdAt;
  if (!Number.isFinite(createdAt)) {
    try {
      createdAt = statSync(file).mtimeMs;
    } catch {
      return false;
    }
  }
  if (now() - createdAt > staleMs) return true;
  return (
    info !== null &&
    info.host === hostname() &&
    Number.isInteger(info.pid) &&
    !isAlive(info.pid)
  );
}

export function lockState(
  file,
  { staleMs = 60_000, now = Date.now, isAlive = pidAlive } = {},
) {
  let content;
  try {
    content = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "absent";
    throw error;
  }
  return lockIsStale(file, content, { staleMs, now, isAlive })
    ? "stale"
    : "held";
}

function takeStaleLock(file, content) {
  const moved = `${file}.stale-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    renameRetry(file, moved);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (readFileSync(moved, "utf8") !== content) {
    try {
      linkSync(moved, file);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  unlinkRetry(moved);
}

function holdBreakGuard(guard, { staleMs, now }) {
  try {
    closeSync(openSync(guard, "wx", 0o600));
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  try {
    if (now() - statSync(guard).mtimeMs > staleMs) unlinkRetry(guard);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return false;
}

function releaseGuard(guard) {
  try {
    unlinkRetry(guard);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function breakStaleLock(file, options) {
  let content;
  try {
    content = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return true;
    if (isTransient(error, options.platform)) return false;
    throw error;
  }
  if (!lockIsStale(file, content, options)) return false;
  const guard = `${file}.break`;
  if (!holdBreakGuard(guard, options)) return false;
  try {
    takeStaleLock(file, content);
  } finally {
    releaseGuard(guard);
  }
  return true;
}

export function acquireLock(
  dir,
  {
    name = ".lock",
    staleMs = 60_000,
    timeoutMs = 10_000,
    retryMs = 20,
    now = Date.now,
    isAlive = pidAlive,
    open = openSync,
    platform = process.platform,
  } = {},
) {
  const file = join(dir, name);
  const token = randomBytes(8).toString("hex");
  const deadline = now() + timeoutMs;
  let lastTransient = null;
  for (;;) {
    let failedNow = false;
    try {
      const fd = open(file, "wx", 0o600);
      writeSync(
        fd,
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          token,
          createdAt: now(),
        }),
      );
      closeSync(fd);
      return () => {
        let content;
        try {
          content = readFileSync(file, "utf8");
        } catch (error) {
          if (error.code === "ENOENT") return;
          throw error;
        }
        if (parseLock(content)?.token === token) unlinkRetry(file);
      };
    } catch (error) {
      if (error.code !== "EEXIST" && !isTransient(error, platform)) throw error;
      if (error.code !== "EEXIST") {
        lastTransient = error;
        failedNow = true;
      }
    }
    const broke = breakStaleLock(file, { staleMs, now, isAlive, platform });
    if (now() > deadline) {
      throw new LockError(
        "LOCK_TIMEOUT",
        lastTransient === null
          ? `Timed out waiting for the lock ${file}`
          : `Timed out waiting for the lock ${file} (last error: ${lastTransient.code})`,
      );
    }
    if (broke && !failedNow) continue;
    sleep(retryMs);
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
