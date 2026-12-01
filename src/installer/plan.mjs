import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { InstallerError } from "./confine.mjs";
import { currentVersion } from "./engine.mjs";
import { inspectSpecs, linkSpecs, listSkillNames } from "./links.mjs";
import {
  KIT_REL,
  createManifest,
  effectiveKit,
  readLock,
} from "./manifest.mjs";
import { locateBlock } from "./md-block.mjs";
import { parseJsonObject } from "./json-merge.mjs";
import { parseFrontmatter } from "../../payload/core/lib/frontmatter.mjs";
import { loadRoles } from "../../payload/core/lib/compiler/roles.mjs";
import { enabledTargets } from "../../payload/core/lib/compiler/targets/index.mjs";
import { generatedBy } from "../../payload/core/lib/compiler/targets/shared.mjs";

export function readConnectors(kit) {
  const list = kit.connectors ?? [];
  const valid =
    Array.isArray(list) &&
    list.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        /^[a-z0-9][a-z0-9-]*$/.test(item.name ?? "") &&
        typeof item.command === "string" &&
        item.command !== "" &&
        Array.isArray(item.args ?? []) &&
        (item.args ?? []).every((arg) => typeof arg === "string"),
    );
  if (!valid) {
    throw new InstallerError(
      "CONNECTOR_INVALID",
      "kit.json connectors is malformed",
    );
  }
  return list.map((item) => ({
    name: item.name,
    enabled: item.enabled === true,
    command: item.command,
    args: item.args ?? [],
  }));
}

export function plannedFiles(coreDir, workspace, kit) {
  const roles = loadRoles(coreDir, workspace);
  const files = [{ path: "AGENTS.md", kind: "block" }];
  for (const target of enabledTargets(kit)) {
    for (const role of roles) {
      files.push({ path: target.renderRole(role, kit).path, kind: "agent" });
    }
    for (const file of target.entrypoints(kit).files) {
      files.push({ path: file.path, kind: "block" });
    }
  }
  return files;
}

function isGeneratedText(text) {
  try {
    return parseFrontmatter(text).data["generated-by"] === generatedBy;
  } catch {
    return false;
  }
}

function describeFile(workspace, file) {
  const abs = join(workspace, file.path);
  if (!existsSync(abs)) return { action: "create", path: file.path };
  const text = readFileSync(abs, "utf8");
  if (file.kind === "agent") {
    return isGeneratedText(text)
      ? { action: "update", path: file.path }
      : {
          action: "skip",
          path: file.path,
          detail: "exists without generated-by; left alone",
        };
  }
  try {
    return locateBlock(text) === null
      ? { action: "merge", path: file.path, detail: "append block, back up" }
      : { action: "update", path: file.path };
  } catch (error) {
    return { action: "skip", path: file.path, detail: error.message };
  }
}

function describeJson(workspace, rel, willOwn) {
  const abs = join(workspace, rel);
  if (!existsSync(abs)) {
    return willOwn ? { action: "create", path: rel } : null;
  }
  if (!willOwn) return null;
  const parsed = parseJsonObject(readFileSync(abs, "utf8"));
  return parsed.ok
    ? { action: "merge", path: rel, detail: "kit keys only, back up" }
    : {
        action: "skip",
        path: rel,
        detail: "not plain JSON; left untouched, snippet printed",
      };
}

export function describeEngine({ path, versionId }) {
  if (!existsSync(path)) {
    return `create ${path} and install version ${versionId}`;
  }
  const versionDir = join(path, "versions", versionId);
  if (!existsSync(versionDir)) return `install version ${versionId}`;
  return currentVersion(path) === versionId
    ? `reuse version ${versionId}`
    : `switch current to existing version ${versionId}`;
}

function describeKit(workspace) {
  const exists = existsSync(join(workspace, KIT_REL));
  return {
    action: exists ? "keep" : "create",
    path: KIT_REL,
    detail: exists ? "user-owned, never overwritten" : "seed from defaults",
  };
}

export function buildPlan({
  workspace,
  detection,
  engine,
  versionId,
  packageRoot,
  engineRoot,
  options = {},
  thirdParty = [],
}) {
  const payloadRoot = join(packageRoot, "payload");
  const kit = effectiveKit(workspace, payloadRoot);
  const manifest = createManifest(readLock(workspace));
  const specs = linkSpecs({
    workspace,
    engineRoot: engineRoot ?? engine.path,
    skillNames: listSkillNames(payloadRoot),
    kit,
    copy: options.copy,
  });
  const links = inspectSpecs(specs, {
    workspace,
    engineRoot: engineRoot ?? engine.path,
    manifest,
  }).map((spec) => {
    if (spec.state === "foreign") {
      return {
        action: "skip",
        path: spec.rel,
        detail: "exists and is not a kit link; left alone",
      };
    }
    const verb = spec.copy ? "copy" : "link";
    return spec.state === "ok" || spec.state === "copy-clean"
      ? { action: "keep", path: spec.rel, detail: verb }
      : { action: verb, path: spec.rel };
  });
  const generated = plannedFiles(join(payloadRoot, "core"), workspace, kit).map(
    (file) => describeFile(workspace, file),
  );
  const connectors = readConnectors(kit);
  const claudeOn = kit.harnesses?.claude?.enabled === true;
  const enabled = connectors.filter((item) => item.enabled);
  const json = claudeOn
    ? [
        describeJson(workspace, ".claude/settings.json", true),
        describeJson(workspace, ".mcp.json", enabled.length > 0),
      ].filter(Boolean)
    : [];
  return {
    workspace,
    repos: detection.repos,
    engine: {
      ...engine,
      action: describeEngine({ path: engine.path, versionId }),
    },
    versionId,
    harnesses: detection.harnesses,
    unsupported: detection.unsupported,
    items: [describeKit(workspace), ...links, ...generated, ...json],
    connectorsEnabled: enabled.map((item) => item.name),
    thirdParty,
  };
}

function groupKey(path) {
  const parts = path.split("/");
  return parts.length > 2 ? parts.slice(0, 2).join("/") : path;
}

export function summarizeItems(items) {
  const groups = new Map();
  for (const item of items) {
    const key = `${item.action}\0${groupKey(item.path)}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const lines = [];
  for (const [key, members] of groups) {
    const [action, folder] = key.split("\0");
    if (members.length > 3) {
      lines.push(
        `  ${action.padEnd(7)} ${folder}/ (${members.length} entries)`,
      );
      continue;
    }
    for (const item of members) {
      lines.push(
        `  ${action.padEnd(7)} ${item.path}${item.detail ? `  (${item.detail})` : ""}`,
      );
    }
  }
  return lines;
}

export function formatPlan(plan) {
  const repoText =
    plan.repos.length === 0
      ? "no child repos"
      : `${plan.repos.length} child repos: ${plan.repos.join(", ")}`;
  const harnessText = Object.entries(plan.harnesses)
    .map(
      ([id, info]) =>
        `${id} (${info.detected ? `detected: ${info.signals.join(", ")}` : "not detected"})`,
    )
    .join("; ");
  const lines = [
    `Workspace: ${plan.workspace} (${repoText})`,
    `Harnesses: ${harnessText}`,
  ];
  if (plan.unsupported.length > 0) {
    lines.push(`Not supported in v1: ${plan.unsupported.join(", ")}`);
  }
  lines.push(
    `Engine: ${plan.engine.path} [${plan.engine.source}] ${plan.engine.action}`,
    "Plan:",
    ...summarizeItems(plan.items),
  );
  if (plan.connectorsEnabled.length > 0) {
    lines.push(`Connectors enabled: ${plan.connectorsEnabled.join(", ")}`);
  }
  if (plan.thirdParty.length > 0) {
    lines.push("Third-party skills to install:");
    for (const skill of plan.thirdParty) {
      lines.push(
        `  ${skill.name}  ${skill.repo}@${skill.commit.slice(0, 8)}  ${skill.license}`,
      );
    }
  }
  return lines;
}
