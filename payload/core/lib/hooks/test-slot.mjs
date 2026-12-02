import { createHash, randomBytes } from "node:crypto";
import { constants as osConstants } from "node:os";
import {
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { clearInterval, setInterval } from "node:timers";
import { spawnCommand } from "../spawn-command.mjs";
import { ensureHooksDir, hooksDir } from "./queue.mjs";
import { realNearest } from "./paths.mjs";

const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const DEFAULT_STALE_MS = 5 * 60_000;
const POLL_MS = 400;

export function slotPath(workspace, env = process.env) {
  const key = createHash("sha1").update(realNearest(workspace)).digest("hex");
  return join(hooksDir(env), `test-slot-${key.slice(0, 16)}.lock`);
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function readHolder(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function ageMs(path) {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

function tryAcquire(path, holder) {
  const temp = `${path}.${process.pid}.${holder.token}.tmp`;
  writeFileSync(temp, JSON.stringify(holder), { flag: "wx", mode: 0o600 });
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    unlinkSync(temp);
  }
}

function isStale(path, holder, staleMs) {
  const age = ageMs(path);
  if (age === null) return false;
  if (holder === null) return age > staleMs;
  return !pidAlive(holder.pid) || age > staleMs;
}

function breakStale(path, seen) {
  const parked = `${path}.stale.${process.pid}.${randomBytes(3).toString("hex")}`;
  try {
    renameSync(path, parked);
  } catch {
    return;
  }
  const moved = readHolder(parked);
  if (moved?.token !== seen?.token) {
    try {
      linkSync(parked, path);
    } catch {
      return;
    } finally {
      unlinkSync(parked);
    }
    return;
  }
  unlinkSync(parked);
}

function release(path, token) {
  if (readHolder(path)?.token === token) {
    try {
      unlinkSync(path);
    } catch {
      return;
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function acquireSlot({
  path,
  command,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  staleMs = DEFAULT_STALE_MS,
  onWait = () => {},
}) {
  mkdirSync(dirname(path), { recursive: true });
  const holder = {
    pid: process.pid,
    token: randomBytes(8).toString("hex"),
    command: command.join(" ").slice(0, 200),
    startedAt: Date.now(),
  };
  const deadline = Date.now() + timeoutMs;
  let announced = false;
  for (;;) {
    if (tryAcquire(path, holder)) return holder;
    const current = readHolder(path);
    if (isStale(path, current, staleMs)) {
      breakStale(path, current);
      continue;
    }
    if (!announced) {
      announced = true;
      onWait(current);
    }
    if (Date.now() >= deadline) return null;
    await sleep(POLL_MS);
  }
}

function exitCodeOf(code, signal) {
  if (code !== null) return code;
  return 128 + (osConstants.signals[signal] ?? 0);
}

function startChild(command, env) {
  try {
    return {
      child: spawnCommand(command[0], command.slice(1), {
        stdio: "inherit",
        env,
      }),
    };
  } catch (error) {
    return { error };
  }
}

function runCommand(command, env, stderr) {
  return new Promise((resolve) => {
    const started = startChild(command, env);
    if (started.error) {
      stderr(`test-slot: cannot run ${command[0]}: ${started.error.message}\n`);
      resolve(started.error.code === "ENOENT" ? 127 : 126);
      return;
    }
    const { child } = started;
    const forward = (signal) => () => child.kill(signal);
    process.once("SIGINT", forward("SIGINT"));
    process.once("SIGTERM", forward("SIGTERM"));
    child.on("error", (error) => {
      stderr(`test-slot: cannot run ${command[0]}: ${error.message}\n`);
      resolve(error.code === "ENOENT" ? 127 : 126);
    });
    child.on("close", (code, signal) => resolve(exitCodeOf(code, signal)));
  });
}

export async function runInSlot({
  workspace,
  command,
  env = process.env,
  timeoutMs,
  staleMs = DEFAULT_STALE_MS,
  stderr = (text) => process.stderr.write(text),
}) {
  if (ensureHooksDir(env) === null) {
    stderr(
      "test-slot: the shared hooks folder is not private to this user; running without the slot\n",
    );
    return runCommand(command, env, stderr);
  }
  const path = slotPath(workspace, env);
  const holder = await acquireSlot({
    path,
    command,
    timeoutMs,
    staleMs,
    onWait: (current) =>
      stderr(
        `test-slot: waiting for ${current?.command ?? "another test run"} (pid ${current?.pid ?? "?"})\n`,
      ),
  });
  if (holder === null) {
    stderr("test-slot: timed out waiting for the slot\n");
    return 75;
  }
  const beat = setInterval(
    () => {
      const now = new Date();
      try {
        utimesSync(path, now, now);
      } catch {
        return;
      }
    },
    Math.max(1000, Math.floor(staleMs / 3)),
  );
  beat.unref();
  try {
    return await runCommand(command, env, stderr);
  } finally {
    clearInterval(beat);
    release(path, holder.token);
  }
}
