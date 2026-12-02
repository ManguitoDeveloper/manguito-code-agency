import { parseFrontmatter, stringifyFrontmatter } from "../frontmatter.mjs";
import { findMemorySecret } from "../hooks/secrets.mjs";
import { MemoryError } from "./errors.mjs";

export const TYPES = ["rule", "fact", "decision", "gotcha", "preference"];
export const MAX_RAW_BYTES = 2048;
const MAX_NAME = 80;
const MAX_DESCRIPTION = 200;
const MAX_SLUG = 60;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export function slugify(name) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/, "");
  return WINDOWS_RESERVED.test(slug) ? `${slug}-note` : slug;
}

export function assertSlug(slug) {
  if (
    typeof slug !== "string" ||
    !SLUG.test(slug) ||
    WINDOWS_RESERVED.test(slug)
  ) {
    throw new MemoryError(`invalid slug: ${slug}`);
  }
}

function singleLine(label, value, max) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") throw new MemoryError(`${label} is required`);
  if (/[\r\n]/.test(text)) throw new MemoryError(`${label} must be one line`);
  if (text.length > max) {
    throw new MemoryError(`${label} is over ${max} characters`);
  }
  return text;
}

export function checkDescription(value) {
  return singleLine("description", value, MAX_DESCRIPTION);
}

export function checkType(type) {
  if (!TYPES.includes(type)) {
    throw new MemoryError(`type must be one of ${TYPES.join(", ")}`);
  }
  return type;
}

export function checkContent({ name, description, body }) {
  const raw = `${name}\n${description}\n${body}`;
  if (Buffer.byteLength(raw) > MAX_RAW_BYTES) {
    throw new MemoryError(`content is over ${MAX_RAW_BYTES} bytes`);
  }
  const secret = findMemorySecret(raw);
  if (secret !== null)
    throw new MemoryError(`refused: content has a ${secret}`);
}

export function checkFields(fields) {
  const name = singleLine("name", fields.name, MAX_NAME);
  const description = checkDescription(fields.description);
  const type = checkType(fields.type);
  const body = fields.body ?? "";
  checkContent({ name, description, body });
  return { name, description, type, body };
}

export function buildEntry(data, body) {
  const text = body.endsWith("\n") || body === "" ? body : `${body}\n`;
  return stringifyFrontmatter(data, text);
}

export function parseEntry(text) {
  const { data, body } = parseFrontmatter(text);
  return { data, body };
}
