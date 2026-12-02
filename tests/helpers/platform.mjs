import { join } from "node:path";

export const onWindows = process.platform === "win32";

export const posixOnly = (reason) =>
  onWindows ? { skip: `POSIX only: ${reason}` } : {};

export const unprivilegedPosixOnly = (reason) =>
  onWindows || process.getuid?.() === 0
    ? { skip: `POSIX and not root: ${reason}` }
    : {};

export const windowsOnly = (reason) =>
  onWindows ? {} : { skip: `Windows only: ${reason}` };

export const winPath = (path) => path.replaceAll("/", "\\");

export const nativePath = (path) => (onWindows ? winPath(path) : path);

export const linkTarget = (base, rel) => (onWindows ? join(base, rel) : rel);

export const slashPath = (path) => path.replaceAll("\\", "/");

export const escapeRegExp = (text) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const jsonText = (value) => JSON.stringify(value).slice(1, -1);

export const shellWords = (...words) =>
  words.map((word) => `"${word}"`).join(" ");
