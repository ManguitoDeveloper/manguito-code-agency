import {
  lstatSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join, posix } from "node:path";
import { randomBytes } from "node:crypto";
import { renameRetry, retryTransient } from "./fs-retry.mjs";
import { withLock } from "./lock.mjs";

export const CURRENT = "current";
const ASIDE_PREFIX = ".current-old-";
const FLIP_LOCK = ".flip.lock";
const READ_RETRIES = 150;
const READ_RETRY_MS = 10;

export class EngineCurrentError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "EngineCurrentError";
    this.code = code;
  }
}

function waitSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const ENGINE_LINK_HINT =
  "Choose an engine folder on a filesystem that allows links (--engine <dir>).";

function suffix() {
  return `${process.pid}-${randomBytes(4).toString("hex")}`;
}

function tools({ platform = process.platform, fs = {}, sleep = waitSync }) {
  return {
    platform,
    sleep,
    io: {
      lstatSync,
      readdirSync,
      readlinkSync,
      renameSync,
      rmSync,
      symlinkSync,
      ...fs,
    },
  };
}

export function makeLink(
  target,
  path,
  { symlink = symlinkSync, type, hint = "" } = {},
) {
  try {
    if (type === undefined) symlink(target, path);
    else symlink(target, path, type);
  } catch (error) {
    if (error.code !== "EPERM" && error.code !== "EACCES") throw error;
    throw new EngineCurrentError(
      "SYMLINK_UNAVAILABLE",
      `Cannot create ${path} here (${error.code}); links are not available.${hint === "" ? "" : ` ${hint}`}`,
    );
  }
}

export function readCurrentTarget(dir, options = {}) {
  const { platform, io, sleep } = tools(options);
  const file = join(dir, CURRENT);
  const windows = platform === "win32";
  const retries = windows ? READ_RETRIES : 5;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return io.readlinkSync(file);
    } catch (error) {
      if (error.code === "ENOENT" && !windows) return null;
      if (error.code !== "ENOENT" && error.code !== "EINVAL") throw error;
      if (attempt >= retries) return null;
      sleep(windows ? READ_RETRY_MS : 2);
    }
  }
}

function lastSegment(target) {
  return target.split(/[\\/]/).filter(Boolean).at(-1);
}

export function currentId(dir, options = {}) {
  const target = readCurrentTarget(dir, options);
  return target === null ? null : lastSegment(target);
}

function normalized(path) {
  return path
    .replace(/^\\\\\?\\/, "")
    .replaceAll("\\", "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

export function pointsAt(dir, id, options = {}) {
  const target = readCurrentTarget(dir, options);
  if (target === null) return false;
  if (tools(options).platform !== "win32") {
    return target === posix.join("versions", id);
  }
  return normalized(target) === normalized(join(dir, "versions", id));
}

function flipLock(dir, fn) {
  return withLock(dir, fn, {
    name: FLIP_LOCK,
    staleMs: 10_000,
    timeoutMs: 30_000,
    retryMs: 5,
  });
}

export function flipCurrent(dir, id, options = {}) {
  const { platform, io, sleep } = tools(options);
  const current = join(dir, CURRENT);
  const temp = join(dir, `.current-${suffix()}`);
  const retry = { platform, sleep };
  const symlink = io.symlinkSync;
  if (platform !== "win32") {
    makeLink(posix.join("versions", id), temp, {
      symlink,
      hint: ENGINE_LINK_HINT,
    });
    try {
      renameRetry(temp, current, { rename: io.renameSync, ...retry });
    } catch (error) {
      io.rmSync(temp, { force: true });
      throw error;
    }
    return;
  }
  const serialize = options.lock ?? flipLock;
  serialize(dir, () => {
    makeLink(join(dir, "versions", id), temp, {
      symlink,
      type: "junction",
      hint: ENGINE_LINK_HINT,
    });
    swapJunction({ dir, temp, io, retry });
  });
}

function swapJunction({ dir, temp, io, retry }) {
  const current = join(dir, CURRENT);
  const aside = join(dir, `${ASIDE_PREFIX}${suffix()}`);
  const rename = (from, to) =>
    renameRetry(from, to, { rename: io.renameSync, ...retry });
  let moved = false;
  try {
    try {
      rename(current, aside);
      moved = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    rename(temp, current);
  } catch (error) {
    if (moved) rename(aside, current);
    retryTransient(() => io.rmSync(temp, { force: true }), retry);
    throw error;
  }
  if (moved) retryTransient(() => io.rmSync(aside, { force: true }), retry);
}

export function recoverCurrent(dir, options = {}) {
  const { platform, io, sleep } = tools(options);
  const current = join(dir, CURRENT);
  if (io.lstatSync(current, { throwIfNoEntry: false }) !== undefined) {
    return false;
  }
  const leftovers = io
    .readdirSync(dir)
    .filter((name) => name.startsWith(ASIDE_PREFIX))
    .map((name) => ({
      name,
      mtimeMs: io.lstatSync(join(dir, name)).mtimeMs,
    }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (leftovers.length === 0) return false;
  renameRetry(join(dir, leftovers[0].name), current, {
    rename: io.renameSync,
    platform,
    sleep,
  });
  return true;
}
