import { randomBytes } from "node:crypto";
import { linkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renameRetry } from "../../payload/core/lib/fs-retry.mjs";
import {
  LOCK_KEY_BYTES,
  LOCK_KEY_FILE,
  keyIdOf,
  lockMac,
  readLockKey,
} from "../../payload/core/lib/lock-verify.mjs";

export function ensureLockKey(engineDir) {
  const existing = readLockKey(engineDir);
  if (existing !== null) return existing;
  const path = join(engineDir, LOCK_KEY_FILE);
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(temp, randomBytes(LOCK_KEY_BYTES), { flag: "wx", mode: 0o600 });
  try {
    linkSync(temp, path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    rmSync(temp, { force: true });
  }
  return readLockKey(engineDir);
}

export function rotateLockKey(engineDir) {
  const path = join(engineDir, LOCK_KEY_FILE);
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(temp, randomBytes(LOCK_KEY_BYTES), { flag: "wx", mode: 0o600 });
  renameRetry(temp, path);
  return readLockKey(engineDir);
}

export function sealLock(body, { key, workspace }) {
  const sealed = { ...body, keyId: keyIdOf(key) };
  return { ...sealed, signature: lockMac(sealed, key, workspace) };
}
