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

export function toPosix(path) {
  return path.split(sep).join("/");
}

export function realNearest(target) {
  const abs = resolve(target);
  const tail = [];
  let current = abs;
  for (;;) {
    try {
      return join(realpathSync(current), ...tail);
    } catch {
      const parent = dirname(current);
      if (parent === current) return abs;
      tail.unshift(basename(current));
      current = parent;
    }
  }
}

export function isInside(target, dir) {
  const rel = relative(dir, target);
  if (rel === "") return true;
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function relativePosix(base, target) {
  return isInside(target, base) ? toPosix(relative(base, target)) : null;
}
