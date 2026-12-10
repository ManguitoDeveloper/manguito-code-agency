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
