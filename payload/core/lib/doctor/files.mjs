import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256, treeHash } from "../digest.mjs";
import {
  blockFiles,
  extractBlock,
  hasLine,
} from "../compiler/managed-block.mjs";

const ANTIGRAVITY_CAP_BYTES = 24 * 1024;

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

export function checkLinks(add, { ws, lock }) {
  const bad = [];
  let count = 0;
  for (const entry of lock.entries) {
    const abs = join(ws, entry.path);
    if (entry.mode === "linked") {
      count += 1;
      if (!existsSync(abs)) bad.push(`${entry.path} (broken or missing)`);
    } else if (entry.mode === "copied") {
      count += 1;
      if (!existsSync(abs)) bad.push(`${entry.path} (missing)`);
      else if (treeHash(abs) !== entry.sha256)
        bad.push(`${entry.path} (edited copy)`);
    }
  }
  if (bad.length === 0)
    add("links", "ok", `${count} links and copies in place`);
  else add("links", "fail", `${bad.join("; ")}; run mca init or mca upgrade`);
}

export function checkGenerated(add, { ws, lock }) {
  const edited = [];
  const missing = [];
  for (const entry of lock.entries) {
    if (entry.mode !== "created" || Array.isArray(entry.keys)) continue;
    if (blockFiles.includes(entry.path)) continue;
    const abs = join(ws, entry.path);
    if (!existsSync(abs)) missing.push(entry.path);
    else if (sha256(readFileSync(abs)) !== entry.sha256)
      edited.push(entry.path);
  }
  if (missing.length > 0) {
    add("generated", "warn", `missing: ${missing.join(", ")}; run mca sync`);
  } else if (edited.length > 0) {
    add("generated", "warn", `locally edited: ${edited.join(", ")}`);
  } else add("generated", "ok", "generated files match the lock");
}

export function checkMarkdown(add, { ws, kit }) {
  const agents = readText(join(ws, "AGENTS.md"));
  let block;
  try {
    block = agents === null ? null : extractBlock(agents);
  } catch (error) {
    add("agents-md", "fail", error.message);
    return;
  }
  if (block === null) {
    add("agents-md", "fail", "AGENTS.md has no managed block; run mca init");
    return;
  }
  const bytes = Buffer.byteLength(block);
  const limit = kit.budget?.alwaysOnBytes ?? 12000;
  if (bytes > limit) {
    add("budget", "fail", `AGENTS.md block is ${bytes} bytes, over ${limit}`);
  } else add("budget", "ok", `AGENTS.md block is ${bytes} of ${limit} bytes`);
  const gemini = readText(join(ws, "GEMINI.md"));
  const combined = Buffer.byteLength(agents) + Buffer.byteLength(gemini ?? "");
  if (gemini !== null && combined > ANTIGRAVITY_CAP_BYTES) {
    add(
      "gemini-size",
      "warn",
      `AGENTS.md + GEMINI.md is ${combined} bytes, over 24 KB`,
    );
  }
  if (kit.harnesses?.claude?.enabled === true) {
    const claude = readText(join(ws, "CLAUDE.md"));
    if (claude !== null && hasLine(claude, "@AGENTS.md"))
      add("claude-import", "ok", "CLAUDE.md imports @AGENTS.md");
    else
      add(
        "claude-import",
        "fail",
        "CLAUDE.md is missing the @AGENTS.md import",
      );
  }
}
