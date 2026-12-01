import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseFrontmatter } from "../frontmatter.mjs";
import { compileAgentsBlock } from "./agents-md.mjs";
import { defaultCoreDir, loadKit } from "./kit.mjs";
import { applyBlock, renderBlock } from "./managed-block.mjs";
import { loadRoles } from "./roles.mjs";
import { generatedBy } from "./targets/shared.mjs";
import { enabledTargets } from "./targets/index.mjs";

function readIfExists(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function isGenerated(text) {
  try {
    return parseFrontmatter(text).data["generated-by"] === generatedBy;
  } catch {
    return false;
  }
}

function confined(root, target) {
  let probe = target;
  while (!existsSync(probe)) probe = dirname(probe);
  const rel = relative(realpathSync(root), realpathSync(probe));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function planFiles({ workspace, kit, roles, targets, agents }) {
  const plan = [];
  plan.push({ path: "AGENTS.md", kind: "block", content: agents.block });
  for (const target of targets) {
    for (const role of roles) {
      const { path, content } = target.renderRole(role, kit);
      plan.push({ path, kind: "agent", content });
    }
    for (const file of target.entrypoints(kit).files) {
      plan.push({
        path: file.path,
        kind: "block",
        content: renderBlock(file.block),
      });
    }
  }
  return plan.map((entry) => ({ ...entry, abs: join(workspace, entry.path) }));
}

function nextContent(entry) {
  const existing = readIfExists(entry.abs);
  if (entry.kind === "agent") {
    if (existing !== null && !isGenerated(existing)) {
      return {
        skip: "exists without generated-by; not overwritten",
        refused: false,
      };
    }
    return { content: entry.content, existing };
  }
  try {
    return { content: applyBlock(existing, entry.content), existing };
  } catch (error) {
    return { skip: error.message, refused: true };
  }
}

export function sync({ workspace, coreDir = defaultCoreDir }) {
  const root = resolve(workspace);
  const kit = loadKit(root);
  const roles = loadRoles(coreDir, root);
  const targets = enabledTargets(kit);
  const agents = compileAgentsBlock(coreDir, root, kit);
  const plan = planFiles({ workspace: root, kit, roles, targets, agents });
  const result = {
    written: [],
    unchanged: [],
    skipped: [],
    blockBytes: agents.bytes,
  };
  for (const entry of plan) {
    if (!confined(root, entry.abs)) {
      result.skipped.push({
        path: entry.path,
        reason: "resolves outside the workspace",
        refused: true,
      });
      continue;
    }
    const next = nextContent(entry);
    if (next.skip) {
      result.skipped.push({
        path: entry.path,
        reason: next.skip,
        refused: next.refused,
      });
      continue;
    }
    if (next.existing === next.content) {
      result.unchanged.push(entry.path);
      continue;
    }
    mkdirSync(dirname(entry.abs), { recursive: true });
    writeFileSync(entry.abs, next.content);
    result.written.push(entry.path);
  }
  return result;
}
