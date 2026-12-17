import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

const DEFAULT_MAX_BYTES = 4096;

export function readRegularFile(path, maxBytes = DEFAULT_MAX_BYTES) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const buffer = Buffer.alloc(stat.size);
    const length = readSync(fd, buffer, 0, stat.size, 0);
    return buffer.toString("utf8", 0, length);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

function openNoFollow(path) {
  return openSync(
    path,
    constants.O_RDONLY |
      (constants.O_NONBLOCK ?? 0) |
      (constants.O_NOFOLLOW ?? 0),
  );
}

export function forEachLine(path, onLine, options = {}) {
  const {
    needles = [],
    maxFileBytes = GIB,
    maxLineBytes = 16 * MIB,
    chunkBytes = MIB,
    budget = null,
    now = Date.now,
  } = options;
  const result = { ok: false, skippedLines: 0, partial: null };
  let fd;
  try {
    fd = openNoFollow(path);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return result;
    result.ok = true;
    const wanted = needles.map((needle) => Buffer.from(needle));
    let carry = [];
    let carryLength = 0;
    let skipping = false;
    const emit = (line) => {
      if (
        wanted.length > 0 &&
        !wanted.some((needle) => line.includes(needle))
      ) {
        return;
      }
      onLine(line.toString("utf8"));
    };
    const finishLine = (piece) => {
      if (skipping) {
        skipping = false;
      } else if (carryLength + piece.length > maxLineBytes) {
        result.skippedLines += 1;
      } else if (carryLength === 0) {
        emit(piece);
      } else {
        emit(Buffer.concat([...carry, piece]));
      }
      carry = [];
      carryLength = 0;
    };
    const keepPartial = (piece) => {
      if (skipping || piece.length === 0) return;
      if (carryLength + piece.length > maxLineBytes) {
        result.skippedLines += 1;
        skipping = true;
        carry = [];
        carryLength = 0;
        return;
      }
      carry.push(piece);
      carryLength += piece.length;
    };
    let total = 0;
    for (;;) {
      if (total >= maxFileBytes) {
        result.partial = total < stat.size ? "file-size" : null;
        break;
      }
      if (budget !== null && budget.bytesLeft <= 0) {
        result.partial = "total-size";
        break;
      }
      if (budget !== null && now() > budget.deadlineAt) {
        result.partial = "time";
        break;
      }
      const size = Math.min(
        chunkBytes,
        maxFileBytes - total,
        budget === null ? chunkBytes : budget.bytesLeft,
      );
      const chunk = Buffer.allocUnsafe(size);
      const length = readSync(fd, chunk, 0, size, null);
      if (length === 0) break;
      total += length;
      if (budget !== null) budget.bytesLeft -= length;
      let start = 0;
      for (;;) {
        const newline = chunk.indexOf(10, start);
        if (newline === -1 || newline >= length) break;
        finishLine(chunk.subarray(start, newline));
        start = newline + 1;
      }
      keepPartial(chunk.subarray(start, length));
    }
    if (result.partial === null && !skipping && carryLength > 0) {
      finishLine(Buffer.alloc(0));
    }
    return result;
  } catch {
    return result;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
