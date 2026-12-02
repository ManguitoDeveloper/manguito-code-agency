import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { configDocuments, isEmptyDocument, mergeDocument } from "./config.mjs";
import { currentVersion } from "./engine.mjs";
import {
  CORE_REL,
  assertCoreOwned,
  inspectSpecs,
  linkSpecs,
  listSkillNames,
} from "./links.mjs";
import {
  KIT_REL,
  createManifest,
  effectiveKit,
  loadDefaults,
  readInitLock,
} from "./manifest.mjs";
import { locateBlock } from "./md-block.mjs";
import { parseJsonObject } from "./json-merge.mjs";
import {
  isShippedConnector,
  readConnectors,
} from "../../payload/core/lib/compiler/settings/connectors.mjs";
import { planSync } from "../../payload/core/lib/compiler/sync.mjs";

function describeFile(entry) {
  if (entry.skip) {
    return { action: "skip", path: entry.path, detail: entry.skip };
  }
  if (entry.existing === null) return { action: "create", path: entry.path };
  if (entry.existing === entry.content) {
    return { action: "unchanged", path: entry.path };
  }
  const appended =
    entry.kind === "block" && locateBlock(entry.existing) === null;
  return appended
    ? { action: "merge", path: entry.path, detail: "append block, back up" }
    : { action: "update", path: entry.path };
}

function describeJson(workspace, document, entry) {
  const { rel } = document;
  const abs = join(workspace, rel);
  const idle = isEmptyDocument(document);
  if (!existsSync(abs)) {
    return idle ? null : { action: "create", path: rel };
  }
  if (idle && !entry) return null;
  const text = readFileSync(abs, "utf8");
  const parsed = parseJsonObject(text);
  if (!parsed.ok) {
    return {
      action: "skip",
      path: rel,
      detail: "not plain JSON; left untouched, snippet printed",
    };
  }
  const merged = mergeDocument(parsed.value, document, entry ?? {});
  return JSON.stringify(merged.value) === JSON.stringify(parsed.value)
    ? { action: "unchanged", path: rel }
    : { action: "merge", path: rel, detail: "kit keys only, back up" };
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

function quoteWord(word) {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : JSON.stringify(word);
}

function describeConnector(item) {
  return {
    name: item.name,
    line: [item.command, ...item.args].map(quoteWord).join(" "),
    shipped: isShippedConnector(item),
  };
}

function gatesTurnedOff(kit, defaults) {
  return Object.entries(kit.gates ?? {})
    .filter(
      ([name, gate]) =>
        gate?.enabled === false && defaults.gates?.[name]?.enabled === true,
    )
    .map(([name]) => name);
}

export function describeKitSurface(kit, defaults) {
  const connectors = readConnectors(kit)
    .filter((item) => item.enabled)
    .map(describeConnector);
  const notify = kit.gates?.notify;
  const notifyCommand =
    typeof notify?.command === "string" ? notify.command : "";
  return {
    connectors,
    notifyCommand,
    gatesOff: gatesTurnedOff(kit, defaults),
    skillSources: (kit.skills?.thirdParty?.entries ?? []).map(
      (entry) => `${entry.name}  ${entry.repo}`,
    ),
    custom:
      connectors.some((item) => !item.shipped) ||
      (notify?.enabled === true && notifyCommand !== ""),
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
  harnessOverride,
}) {
  const payloadRoot = join(packageRoot, "payload");
  const kit = effectiveKit(workspace, payloadRoot, { harnessOverride });
  const manifest = createManifest(
    readInitLock(workspace, engineRoot ?? engine.path),
  );
  const specs = linkSpecs({
    workspace,
    engineRoot: engineRoot ?? engine.path,
    skillNames: listSkillNames(payloadRoot),
    kit,
    copy: options.copy,
  });
  const inspected = inspectSpecs(specs, {
    workspace,
    engineRoot: engineRoot ?? engine.path,
    manifest,
  });
  assertCoreOwned(inspected, options);
  const links = inspected.map((spec) => {
    if (spec.state === "foreign") {
      return spec.rel === CORE_REL
        ? {
            action: "move",
            path: spec.rel,
            detail: "moved to .agents/.removed, then linked",
          }
        : {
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
  const generated = planSync({
    workspace,
    coreDir: join(payloadRoot, "core"),
    kit,
  }).entries.map(describeFile);
  const json = configDocuments(kit)
    .map((document) =>
      describeJson(workspace, document, manifest.get(document.rel)),
    )
    .filter(Boolean);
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
    kitExisted: existsSync(join(workspace, KIT_REL)),
    surface: describeKitSurface(kit, loadDefaults(payloadRoot)),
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

function formatSurface(surface) {
  const lines = surface.connectors.map(
    (item) =>
      `Connector ${item.name} runs: ${item.line}${item.shipped ? "" : "  (not in the shipped catalog; the harness will ask before enabling it)"}`,
  );
  if (surface.notifyCommand !== "") {
    lines.push(`Notify command: ${surface.notifyCommand}`);
  }
  if (surface.gatesOff.length > 0) {
    lines.push(`Gates turned off: ${surface.gatesOff.join(", ")}`);
  }
  for (const source of surface.skillSources) {
    lines.push(`Third-party skill source in kit.json: ${source}`);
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
  lines.push(...formatSurface(plan.surface));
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
