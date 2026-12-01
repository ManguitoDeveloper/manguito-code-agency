import {
  claudeHooks,
  claudeHookMarker,
} from "../../payload/core/lib/compiler/hooks/claude.mjs";
import { antigravityHooks } from "../../payload/core/lib/compiler/hooks/antigravity.mjs";
import {
  claudeSettingsEntries,
  claudeSettingsRel,
  mcpEntries,
  mcpRel,
} from "../../payload/core/lib/compiler/settings/claude.mjs";
import { readConnectors } from "../../payload/core/lib/compiler/settings/connectors.mjs";
import { mergeHooks, mergeOwned, releaseOwned } from "./json-merge.mjs";

export const antigravityHooksRel = ".agents/hooks.json";

const hookMarkers = { [claudeSettingsRel]: claudeHookMarker };

function harnessOn(kit, id) {
  return kit.harnesses?.[id]?.enabled === true;
}

export function configDocuments(kit) {
  const connectors = readConnectors(kit);
  const claude = harnessOn(kit, "claude");
  return [
    {
      rel: claudeSettingsRel,
      desired: claude ? claudeSettingsEntries(kit, connectors) : [],
      hooks: claude ? claudeHooks() : {},
    },
    {
      rel: mcpRel,
      desired: claude ? mcpEntries(connectors) : [],
      hooks: {},
    },
    {
      rel: antigravityHooksRel,
      desired: harnessOn(kit, "antigravity")
        ? Object.entries(antigravityHooks())
        : [],
      hooks: {},
    },
  ];
}

export function isEmptyDocument(document) {
  return (
    document.desired.length === 0 && Object.keys(document.hooks).length === 0
  );
}

function withHooks(value, rel, groups) {
  const marker = hookMarkers[rel];
  return marker === undefined ? value : mergeHooks(value, groups, marker);
}

export function mergeDocument(current, document, previous = {}) {
  const merged = mergeOwned(current, document.desired, previous);
  return {
    ...merged,
    value: withHooks(merged.value, document.rel, document.hooks),
  };
}

export function releaseDocument(current, rel, entry) {
  return withHooks(releaseOwned(current, entry), rel, {});
}
