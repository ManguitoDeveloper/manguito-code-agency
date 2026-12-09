import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TextDecoder } from "node:util";
import {
  ALLOWED_ELEMENTS,
  BANNED_ATTRIBUTES,
  LINK_SCHEMES,
  LOADER_ATTRIBUTES,
  META_NAMES,
} from "./allowlist.mjs";
import { cssProblems } from "./css.mjs";
import { decodeEntities, urlText } from "./entities.mjs";
import { isPlainFile } from "../safe-path.mjs";
import { confine, isPlainName } from "./paths.mjs";
import { tokenize } from "./tokenize.mjs";

export const MAX_BYTES = 5 * 1024 * 1024;

const ATTRIBUTE_NAME = /^[a-z][a-z0-9:_.-]*$/;
const DOCTYPE = /^<!doctype html>/i;
const SCRIPT_TEXT = /<\/?script/i;
const SCRIPT_SCHEME = /^(?:javascript|vbscript):/;
const SCHEME = /^([a-z][a-z0-9+.-]*):/;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp)[;,]/;
const NETWORK_PATH = /^[/\\]{2}|\\/;
const RELATIVE_PAGE =
  /^((?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.html)(?:#.*)?$/s;
const CHARSET_WINDOW = 1024;

const BROWSER_STRIPPED = /[\t\n\r]/g;
const FRAGMENT_LINK = /^#\S*$/;
const WEB_LINK = /^https?:\/\/[\x21-\x7e]+$/i;

function relativeLink(value) {
  const match = RELATIVE_PAGE.exec(value);
  if (match === null) return null;
  const [, target] = match;
  if (target.split("/").some((part) => /^\.{2,}$/.test(part))) return null;
  return { target };
}

function browserTrim(text) {
  const chars = [...text];
  let start = 0;
  let end = chars.length;
  while (start < end && chars[start].charCodeAt(0) <= 0x20) start += 1;
  while (end > start && chars[end - 1].charCodeAt(0) <= 0x20) end -= 1;
  return chars.slice(start, end).join("");
}

function pageLink(attrValue) {
  const value = browserTrim(
    decodeEntities(attrValue).replace(BROWSER_STRIPPED, ""),
  );
  if (FRAGMENT_LINK.test(value) || WEB_LINK.test(value)) {
    return { target: null };
  }
  return relativeLink(value);
}

function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function isHref(name) {
  return name === "href" || name.endsWith(":href");
}

function isSource(name) {
  return name.endsWith("src") || LOADER_ATTRIBUTES.has(name);
}

function hrefAllowed(tag, value) {
  if (tag.name === "image") return DATA_IMAGE.test(value);
  return value.startsWith("#");
}

function attributeRules(tag, attr) {
  const found = [];
  const { name } = attr;
  if (!ATTRIBUTE_NAME.test(name)) found.push("attribute-name");
  if (name.startsWith("on")) found.push("event-handler");
  if (name === "http-equiv") found.push("http-equiv");
  if (BANNED_ATTRIBUTES.has(name)) found.push("external-resource");
  const value = urlText(attr.value);
  if (SCRIPT_SCHEME.test(value)) found.push("script-url");
  if (isHref(name) && tag.name === "a") {
    const scheme = SCHEME.exec(value);
    if (scheme !== null && !LINK_SCHEMES.has(scheme[1])) {
      found.push("link-scheme");
    }
    if (scheme === null && NETWORK_PATH.test(value)) {
      found.push("link-network-path");
    }
    if (pageLink(attr.value) === null) found.push("link-path");
  } else if (isHref(name) && !hrefAllowed(tag, value)) {
    found.push("external-resource");
  } else if (isSource(name) && !DATA_IMAGE.test(value)) {
    found.push("external-resource");
  }
  found.push(...cssProblems(decodeEntities(attr.value)));
  return found;
}

function metaRules(tag) {
  const names = new Map(tag.attrs.map((attr) => [attr.name, attr.value]));
  if (names.has("charset")) return [];
  if (names.has("http-equiv")) return [];
  const metaName = (names.get("name") ?? "").trim().toLowerCase();
  if (META_NAMES.has(metaName) && names.has("content")) return [];
  return ["element-not-allowed"];
}

function tagRules(tag) {
  const found = [];
  if (tag.name === "script") found.push("script");
  else if (!ALLOWED_ELEMENTS.has(tag.name)) found.push("element-not-allowed");
  if (tag.name === "meta" && !tag.closing) found.push(...metaRules(tag));
  for (const attr of tag.attrs) found.push(...attributeRules(tag, attr));
  return found;
}

function charsetOf(tag) {
  return tag.attrs.find((attr) => attr.name === "charset");
}

function charsetFirst(tags, text) {
  const metas = tags.filter(
    (tag) => tag.name === "meta" && charsetOf(tag) !== undefined,
  );
  if (metas.length !== 1) return false;
  const head = tags.findIndex((tag) => tag.name === "head" && !tag.closing);
  if (head === -1 || tags[head + 1] !== metas[0]) return false;
  const value = charsetOf(metas[0]).value.trim().toLowerCase();
  const end = Buffer.byteLength(text.slice(0, metas[0].offset));
  return value === "utf-8" && end < CHARSET_WINDOW;
}

function shellRules(tags, texts, text) {
  const found = [];
  if (!DOCTYPE.test(text)) found.push({ offset: 0, rule: "doctype" });
  const html = tags.find((tag) => tag.name === "html" && !tag.closing);
  const lang = html?.attrs.find((attr) => attr.name === "lang");
  if (html === undefined || (lang?.value ?? "").trim() === "") {
    found.push({ offset: html?.offset ?? 0, rule: "html-lang" });
  }
  if (!charsetFirst(tags, text))
    found.push({ offset: 0, rule: "meta-charset" });
  const body = tags.find((tag) => tag.name === "body");
  const title = texts.find(
    (entry) =>
      entry.name === "title" && entry.offset < (body?.offset ?? Infinity),
  );
  if (title === undefined || title.text.trim() === "") {
    found.push({ offset: title?.offset ?? 0, rule: "title" });
  }
  return found;
}

function duplicateIds(tags) {
  const seen = new Set();
  const found = [];
  for (const tag of tags) {
    for (const attr of tag.attrs.filter((entry) => entry.name === "id")) {
      if (seen.has(attr.value)) {
        found.push({ offset: tag.offset, rule: "duplicate-id" });
      }
      seen.add(attr.value);
    }
  }
  return found;
}

function textRules(texts) {
  return texts.flatMap((entry) => {
    const found = [];
    if (entry.text.includes("<")) {
      found.push({ offset: entry.offset, rule: "markup-in-text-element" });
    }
    if (entry.name === "style") {
      for (const rule of cssProblems(entry.text)) {
        found.push({ offset: entry.offset, rule });
      }
    }
    return found;
  });
}

function textOf(input) {
  if (typeof input === "string") return input;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    return null;
  }
}

function isControl(code) {
  if (code === 9 || code === 10 || code === 13) return false;
  return code < 32;
}

function scatterRules(text) {
  const found = [];
  for (let at = 0; at < text.length; at += 1) {
    if (isControl(text.charCodeAt(at))) {
      found.push({ offset: at, rule: "control-character" });
    }
  }
  for (const match of text.matchAll(new RegExp(SCRIPT_TEXT, "gi"))) {
    found.push({ offset: match.index, rule: "script" });
  }
  return found;
}

export function checkHtml(input) {
  const text = textOf(input);
  if (text === null) return [{ line: 1, rule: "encoding" }];
  const { tags, texts, problems } = tokenize(
    text,
    DOCTYPE.exec(text)?.[0].length ?? 0,
  );
  const found = [
    ...problems,
    ...shellRules(tags, texts, text),
    ...duplicateIds(tags),
    ...textRules(texts),
    ...scatterRules(text),
    ...tags.flatMap((tag) =>
      tagRules(tag).map((rule) => ({ offset: tag.offset, rule })),
    ),
  ];
  const starts = lineStarts(text);
  const seen = new Set();
  return found
    .map(({ offset, rule }) => ({ line: lineAt(starts, offset), rule }))
    .filter(({ line, rule }) => {
      const key = `${line}:${rule}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

function problem(rel, rule, line = 0) {
  return { path: rel, line, rule };
}

export function linkedPages(text) {
  const targets = new Set();
  for (const tag of tokenize(text).tags) {
    if (tag.name !== "a" || tag.closing) continue;
    for (const attr of tag.attrs.filter((entry) => isHref(entry.name))) {
      const parsed = pageLink(attr.value);
      if (parsed?.target) targets.add(parsed.target);
    }
  }
  return [...targets];
}

function missingTargets(rel, abs, text) {
  const folder = dirname(abs);
  return linkedPages(text)
    .filter((target) => !isPlainFile(folder, target))
    .map(() => problem(rel, "link-target-missing"));
}

function checkOne(rel, abs) {
  const stat = lstatSync(abs);
  if (stat.size > MAX_BYTES) return [problem(rel, "too-large")];
  const content = readFileSync(abs);
  const found = checkHtml(content);
  if (found.length > 0) {
    return found.map((entry) => problem(rel, entry.rule, entry.line));
  }
  return missingTargets(rel, abs, content.toString("utf8"));
}

function walk(root, rel, abs, results) {
  const entries = readdirSync(abs, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    const childRel = `${rel}/${entry.name}`;
    const childAbs = join(abs, entry.name);
    if (!isPlainName(entry.name)) {
      results.push({
        rel: childRel,
        problems: [problem(childRel, "bad-name")],
      });
    } else if (entry.isSymbolicLink()) {
      results.push({ rel: childRel, problems: [problem(childRel, "symlink")] });
    } else if (entry.isDirectory()) {
      walk(root, childRel, childAbs, results);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".html")) {
      results.push({ rel: childRel, problems: checkOne(childRel, childAbs) });
    }
  }
}

export function checkTarget({ workspace, cwd, target, kind }) {
  const location = confine({ workspace, cwd, target, kind });
  if (!location.isFolder) {
    return {
      location,
      results: [
        { rel: location.rel, problems: checkOne(location.rel, location.abs) },
      ],
    };
  }
  const results = [];
  walk(location.root, location.rel, location.abs, results);
  return { location, results };
}
