import { realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

export const FOLD_CASE =
  process.platform === "darwin" || process.platform === "win32";
export const MAX_PATH_CHARS = 4096;
export const MAX_PATH_SEGMENTS = 256;
export const MAX_PATHS = 64;

export function foldCase(text) {
  return FOLD_CASE ? text.toLowerCase() : text;
}

export function oversizedPaths(paths) {
  return (
    paths.length > MAX_PATHS ||
    paths.some(
      (path) =>
        path.length > MAX_PATH_CHARS ||
        path.split(sep).length > MAX_PATH_SEGMENTS,
    )
  );
}

export function toPosix(path) {
  return path.split(sep).join("/");
}

export function realNearest(target) {
  const abs = resolve(target);
  if (abs.length > MAX_PATH_CHARS) return abs;
  const tail = [];
  let current = abs;
  for (;;) {
    try {
      return join(realpathSync.native(current), ...tail);
    } catch {
      const parent = dirname(current);
      if (parent === current) return abs;
      tail.unshift(foldCase(basename(current)));
      current = parent;
    }
  }
}

export function createRealResolver() {
  const known = new Map();
  return (target) => {
    const abs = resolve(target);
    let real = known.get(abs);
    if (real === undefined) {
      real = realNearest(abs);
      known.set(abs, real);
    }
    return real;
  };
}

export function isInside(target, dir) {
  const rel = relative(dir, target);
  if (rel === "") return true;
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function relativePosix(base, target) {
  return isInside(target, base) ? toPosix(relative(base, target)) : null;
}
