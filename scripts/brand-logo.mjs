import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EDITOR_ATTRIBUTES =
  /\s(?:xmlns:(?:xlink|serif)|xml:space|serif:id|version)="[^"]*"/g;

/**
 * Strips editor metadata, comments and unused ids from an SVG, keeping the viewBox.
 * @param {string} text SVG markup
 * @returns {string} optimised SVG markup ending in a newline
 */
export function optimizeSvg(text) {
  const stripped = text
    .replace(/<\?xml[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(EDITOR_ATTRIBUTES, "")
    .replace(/\s(?:width|height)="100%"/g, "");
  const used = new Set(
    [...stripped.matchAll(/(?:url\(#|href="#)([^)"]+)/g)].map(
      (match) => match[1],
    ),
  );
  return (
    stripped
      .replace(/\sid="([^"]*)"/g, (all, id) => (used.has(id) ? all : ""))
      .replace(/>\s+</g, "><")
      .trim() + "\n"
  );
}

/**
 * Lists the SVG files that sit directly in a folder.
 * @param {string} directory folder to scan
 * @returns {string[]} absolute paths
 */
export function svgFiles(directory) {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".svg"))
    .sort()
    .map((name) => join(directory, name));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const file of svgFiles(join(root, "docs", "brand"))) {
    const current = readFileSync(file, "utf8");
    const next = optimizeSvg(current);
    if (next === current) continue;
    stale += 1;
    if (check) console.error(`not optimised: ${file}`);
    else writeFileSync(file, next);
  }
  process.exitCode = check && stale ? 1 : 0;
}
