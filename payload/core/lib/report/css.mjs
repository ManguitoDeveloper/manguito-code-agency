import { decodeEntities } from "./entities.mjs";

const ESCAPE = /\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^\n])/g;
const COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g;
const URL_OPEN = /url\s*\(\s*["']?\s*/gi;
const RESOURCE_FUNCTION =
  /(?:^|[^a-z0-9_-])(?:-webkit-)?(?:image-set|cross-fade|image|src|paint|element)\s*\(/i;
const SCRIPTING = /expression\s*\(|-moz-binding|behavior\s*:/i;
const SAFE_URL = /^(?:#|data:image\/(?:png|jpeg|gif|webp)[;,])/i;

function unescape(text) {
  return text.replace(ESCAPE, (_, hex, literal) => {
    if (hex === undefined) return literal;
    const value = Number.parseInt(hex, 16);
    if (value === 0 || value > 0x10ffff) return "\ufffd";
    if (value >= 0xd800 && value <= 0xdfff) return "\ufffd";
    return String.fromCodePoint(value);
  });
}

function badUrl(text) {
  for (const match of text.matchAll(URL_OPEN)) {
    const target = text.slice(match.index + match[0].length);
    if (!SAFE_URL.test(target)) return true;
  }
  return false;
}

function variants(text) {
  const forms = [text, decodeEntities(text)].map(unescape);
  return forms.flatMap((form) => [form, form.replace(COMMENT, "")]);
}

export function cssProblems(text) {
  const found = new Set();
  for (const form of variants(text)) {
    if (/@\s*import/i.test(form)) found.add("css-import");
    if (badUrl(form)) found.add("css-url");
    if (RESOURCE_FUNCTION.test(form)) found.add("css-resource");
    if (SCRIPTING.test(form)) found.add("css-script");
  }
  return [...found];
}
