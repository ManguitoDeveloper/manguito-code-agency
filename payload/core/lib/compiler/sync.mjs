import {
  existsSync,
  lstatSync,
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
  while (lstatSync(probe, { throwIfNoEntry: false }) === undefined) {
    probe = dirname(probe);
  }
  let real;
  try {
    real = realpathSync(probe);
  } catch {
    return false;
  }
  const rel = relative(realpathSync(root), real);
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

export function planSync({ workspace, coreDir = defaultCoreDir, kit }) {
  const root = resolve(workspace);
  const effective = kit ?? loadKit(root);
  const roles = loadRoles(coreDir, root);
  const targets = enabledTargets(effective);
  const agents = compileAgentsBlock(coreDir, root, effective);
  const files = planFiles({
    workspace: root,
    kit: effective,
    roles,
    targets,
    agents,
  });
  const entries = files.map((entry) => {
    if (!confined(root, entry.abs)) {
      return {
        ...entry,
        skip: "resolves outside the workspace",
        refused: true,
      };
    }
    const next = nextContent(entry);
    return { ...entry, ...next };
  });
  return { root, blockBytes: agents.bytes, entries };
}

export function sync({ workspace, coreDir = defaultCoreDir }) {
  const { entries, blockBytes } = planSync({ workspace, coreDir });
  const result = { written: [], unchanged: [], skipped: [], blockBytes };
  for (const entry of entries) {
    if (entry.skip) {
      result.skipped.push({
        path: entry.path,
        reason: entry.skip,
        refused: entry.refused,
      });
    } else if (entry.existing === entry.content) {
      result.unchanged.push(entry.path);
    } else {
      mkdirSync(dirname(entry.abs), { recursive: true });
      writeFileSync(entry.abs, entry.content);
      result.written.push(entry.path);
    }
  }
  return result;
}
