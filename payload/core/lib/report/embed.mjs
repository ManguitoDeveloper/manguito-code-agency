import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { plainProblem } from "../safe-path.mjs";
import { MAX_BYTES } from "./check.mjs";
import { confine, locate } from "./paths.mjs";

export class EmbedError extends Error {
  constructor(rule, rel) {
    super(`${rel} ${rule}`);
    this.name = "EmbedError";
    this.rule = rule;
    this.rel = rel;
  }
}

const HEADROOM = 64 * 1024;
export const MAX_IMAGE_BYTES = Math.floor((MAX_BYTES * 3) / 4) - HEADROOM;
const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const GIF_87 = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61];
const GIF_89 = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

const startsWith = (bytes, signature, offset = 0) =>
  signature.every((byte, index) => bytes[offset + index] === byte);

function imageType(bytes) {
  if (startsWith(bytes, PNG)) return "image/png";
  if (startsWith(bytes, JPEG)) return "image/jpeg";
  if (startsWith(bytes, GIF_87) || startsWith(bytes, GIF_89)) {
    return "image/gif";
  }
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) {
    return "image/webp";
  }
  return null;
}

function locateImage(workspace, cwd, target) {
  if (target.includes("\0")) throw new EmbedError("outside-workspace", "?");
  const found = locate(workspace, cwd, target);
  if (found === null) throw new EmbedError("outside-workspace", target);
  const { root, rel } = found;
  const problem = plainProblem(root, rel);
  if (problem !== null) {
    const rule = problem.code === "NOT_A_FILE" ? "not-a-file" : "symlink";
    throw new EmbedError(rule, rel);
  }
  return { rel, abs: join(root, ...rel.split("/")) };
}

function openImage(abs, rel) {
  try {
    return openSync(abs, READ_FLAGS);
  } catch (error) {
    if (error.code === "ENOENT") throw new EmbedError("missing", rel);
    if (error.code === "ELOOP") throw new EmbedError("symlink", rel);
    throw error;
  }
}

function readImage(abs, rel) {
  const fd = openImage(abs, rel);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new EmbedError("not-a-file", rel);
    if (stat.nlink > 1) throw new EmbedError("hard-link", rel);
    if (stat.size > MAX_IMAGE_BYTES) throw new EmbedError("too-large", rel);
    const bytes = Buffer.alloc(stat.size);
    let filled = 0;
    while (filled < bytes.length) {
      const count = readSync(fd, bytes, filled, bytes.length - filled, null);
      if (count === 0) break;
      filled += count;
    }
    return bytes.subarray(0, filled);
  } finally {
    closeSync(fd);
  }
}

function dataUri(abs, rel) {
  const bytes = readImage(abs, rel);
  const type = imageType(bytes);
  if (type === null) throw new EmbedError("unsupported-type", rel);
  return `data:${type};base64,${bytes.toString("base64")}`;
}

export function embedImage({ workspace, cwd, target }) {
  const { rel, abs } = locateImage(workspace, cwd, target);
  return dataUri(abs, rel);
}

export class InlineError extends Error {
  constructor(problems) {
    super(problems.map((problem) => problem.message).join("\n"));
    this.name = "InlineError";
    this.problems = problems;
  }
}

const PLACEHOLDER = /(<img\b[^>]*?\ssrc=)(["'])embed:([^"'>]*)\2/gi;

function collectUris(workspace, html, rel) {
  const uris = new Map();
  const located = new Map();
  const problems = [];
  let total = 0;
  let count = 0;
  for (const match of html.matchAll(PLACEHOLDER)) {
    const path = match[3];
    count += 1;
    if (located.has(path)) continue;
    try {
      const image = locateImage(workspace, workspace, path);
      located.set(path, image.rel);
      if (!uris.has(image.rel)) {
        const uri = dataUri(image.abs, image.rel);
        total += uri.length;
        if (total > MAX_BYTES) throw new EmbedError("too-large", rel);
        uris.set(image.rel, uri);
      }
    } catch (error) {
      if (!(error instanceof EmbedError)) throw error;
      located.set(path, null);
      problems.push(error);
      if (total > MAX_BYTES) break;
    }
  }
  return { uris, located, problems, count };
}

export function inlineEmbeds(
  { workspace, cwd, target },
  { rename = renameSync } = {},
) {
  const { abs, rel } = confine({ workspace, cwd, target, kind: "file" });
  if (statSync(abs).size > MAX_BYTES) {
    throw new InlineError([new EmbedError("too-large", rel)]);
  }
  const html = readFileSync(abs, "utf8");
  const { uris, located, problems, count } = collectUris(workspace, html, rel);
  if (problems.length > 0) throw new InlineError(problems);
  if (count === 0) return { rel, count: 0 };
  const inlined = html.replace(
    PLACEHOLDER,
    (_, head, quote, path) =>
      `${head}${quote}${uris.get(located.get(path))}${quote}`,
  );
  if (Buffer.byteLength(inlined) > MAX_BYTES) {
    throw new InlineError([new EmbedError("too-large", rel)]);
  }
  const temp = join(dirname(abs), `.inline-${process.pid}-${Date.now()}.tmp`);
  try {
    writeFileSync(temp, inlined, { flag: "wx" });
    rename(temp, abs);
  } catch (error) {
    if (error.code !== "EEXIST") rmSync(temp, { force: true });
    throw error;
  }
  return { rel, count };
}
