import { enabledNames } from "./connectors.mjs";

export const claudeSettingsRel = ".claude/settings.json";
export const mcpRel = ".mcp.json";

export function claudeSettingsEntries(kit, connectors) {
  const known = new Set(connectors.map((item) => item.name));
  const enabled = enabledNames(connectors);
  const entries = [];
  if (kit.memory?.claudeAutoMemory !== "on") {
    entries.push(["autoMemoryEnabled", false]);
  }
  entries.push(["enableAllProjectMcpServers", false]);
  entries.push([
    "enabledMcpjsonServers",
    (current) => [
      ...(Array.isArray(current)
        ? current.filter((name) => !known.has(name))
        : []),
      ...enabled,
    ],
  ]);
  return entries;
}

export function mcpEntries(connectors) {
  return connectors.map((item) => [
    `mcpServers.${item.name}`,
    { command: item.command, args: item.args },
  ]);
}
