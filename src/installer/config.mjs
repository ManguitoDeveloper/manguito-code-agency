import {
  claudeHooks,
  claudeHookMarkers,
} from "../../payload/core/lib/compiler/hooks/claude.mjs";
import { antigravityHooks } from "../../payload/core/lib/compiler/hooks/antigravity.mjs";
import { HOOK_SCRIPT } from "../../payload/core/lib/compiler/hooks/shared.mjs";
import {
  claudeSettingsEntries,
  claudeSettingsItems,
  claudeSettingsRel,
  mcpEntries,
  mcpRel,
} from "../../payload/core/lib/compiler/settings/claude.mjs";
import { readConnectors } from "../../payload/core/lib/compiler/settings/connectors.mjs";
import {
  mergeHooks,
  mergeOwned,
  mergeOwnedItems,
  releaseOwned,
  releaseOwnedItems,
} from "./json-merge.mjs";
import { isAutoRestorable } from "./prior-policy.mjs";

export const antigravityHooksRel = ".agents/hooks.json";

const hookMarkers = { [claudeSettingsRel]: claudeHookMarkers };

function harnessOn(kit, id) {
  return kit.harnesses?.[id]?.enabled === true;
}

export function hookScripts(kit) {
  const wired = ["claude", "antigravity"].some((id) => harnessOn(kit, id));
  return wired ? [HOOK_SCRIPT] : [];
}

function claudeItems(claude, allowRules) {
  if (!claude) return [];
  return allowRules === null ? null : claudeSettingsItems(allowRules);
}

export function configDocuments(
  kit,
  { allowRules = null, claudeVersion = null } = {},
) {
  const connectors = readConnectors(kit);
  const claude = harnessOn(kit, "claude");
  return [
    {
      rel: claudeSettingsRel,
      desired: claude ? claudeSettingsEntries(kit, connectors) : [],
      items: claudeItems(claude, allowRules),
      hooks: claude ? claudeHooks({ claudeVersion }) : {},
    },
    {
      rel: mcpRel,
      desired: claude
        ? mcpEntries(connectors.filter((item) => item.enabled))
        : [],
      items: [],
      hooks: {},
    },
    {
      rel: antigravityHooksRel,
      desired: harnessOn(kit, "antigravity")
        ? Object.entries(antigravityHooks())
        : [],
      items: [],
      hooks: {},
    },
  ];
}

export function isEmptyDocument(document) {
  return (
    document.desired.length === 0 &&
    (document.items ?? []).every(([, list]) => list.length === 0) &&
    Object.keys(document.hooks).length === 0
  );
}

function withHooks(value, rel, groups) {
  const markers = hookMarkers[rel];
  return markers === undefined ? value : mergeHooks(value, groups, markers);
}

function nonEmpty(map) {
  const kept = Object.entries(map).filter(([, list]) => list.length > 0);
  return kept.length > 0 ? Object.fromEntries(kept) : null;
}

function itemPaths(document, previous) {
  return [
    ...new Set([
      ...document.items.map(([path]) => path),
      ...Object.keys(previous.items ?? {}),
      ...Object.keys(previous.declined ?? {}),
    ]),
  ];
}

export function mergeDocument(current, document, previous = {}) {
  const merged = mergeOwned(current, document.desired, previous);
  if (document.items === null) {
    return {
      ...merged,
      value: withHooks(merged.value, document.rel, document.hooks),
      items: previous.items ?? null,
      declined: previous.declined ?? null,
      removed: [],
    };
  }
  const wanted = new Map(document.items);
  let value = merged.value;
  const items = {};
  const declined = {};
  const removed = [];
  for (const path of itemPaths(document, previous)) {
    const result = mergeOwnedItems(
      value,
      path,
      wanted.get(path) ?? [],
      previous,
    );
    value = result.value;
    items[path] = result.items;
    declined[path] = result.declined;
    removed.push(...result.removed);
  }
  return {
    ...merged,
    value: withHooks(value, document.rel, document.hooks),
    items: nonEmpty(items),
    declined: nonEmpty(declined),
    removed,
  };
}

export function releaseDocument(current, rel, entry) {
  const released = releaseOwned(current, entry, (key, value, now) =>
    isAutoRestorable(rel, key, value, now),
  );
  let value = released.value;
  const removed = [];
  for (const path of Object.keys(entry.items ?? {})) {
    const result = releaseOwnedItems(value, path, entry);
    value = result.value;
    removed.push(...result.removed);
  }
  return {
    ...released,
    value: withHooks(value, rel, {}),
    removed,
  };
}
