import { claudeSettingsRel } from "../../payload/core/lib/compiler/settings/claude.mjs";

function isStringArray(value) {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function listedAlready(value, current) {
  return (
    isStringArray(value) &&
    Array.isArray(current) &&
    value.every((name) => current.includes(name))
  );
}

const AUTOMATIC = {
  autoMemoryEnabled: (value) => typeof value === "boolean",
  enableAllProjectMcpServers: (value) => value === false,
  enabledMcpjsonServers: listedAlready,
};

export function isAutoRestorable(rel, key, value, current) {
  if (rel !== claudeSettingsRel) return false;
  const accepts = Object.hasOwn(AUTOMATIC, key) ? AUTOMATIC[key] : undefined;
  return accepts !== undefined && accepts(value, current);
}

export function isWellTypedPrior(key, value) {
  if (!Object.hasOwn(AUTOMATIC, key)) return true;
  return key === "enabledMcpjsonServers"
    ? isStringArray(value)
    : typeof value === "boolean";
}
