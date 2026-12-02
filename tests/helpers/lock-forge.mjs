import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sealLock } from "../../src/installer/lock-seal.mjs";

const LOCK = [".agents", "kit.lock.json"];

export function forgeLock(world, mutate, { sign = true } = {}) {
  const file = join(world.ws, ...LOCK);
  const lock = JSON.parse(readFileSync(file, "utf8"));
  if (!sign) {
    mutate(lock, world);
    writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
    return;
  }
  delete lock.signature;
  delete lock.keyId;
  mutate(lock, world);
  const key = readFileSync(join(world.engine, "lock.key"));
  const sealed = sealLock(lock, { key, workspace: world.ws });
  writeFileSync(file, `${JSON.stringify(sealed, null, 2)}\n`);
}

export const entryAt = (lock, path) =>
  lock.entries.find((item) => item.path === path);
