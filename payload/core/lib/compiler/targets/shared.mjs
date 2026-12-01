import { renderFrontmatter } from "../yaml.mjs";

export const generatedBy = "manguito-code-agency";
export const briefOnlyLine = "Read only your brief and this role.";

export function mapTier(kit, harness, tier) {
  const map = kit.tiers?.[harness] ?? {};
  if (!(tier in map))
    throw new Error(`no ${harness} model mapping for tier ${tier}`);
  return map[tier];
}

export function mapEffort(kit, harness, effort) {
  const map = kit.efforts?.[harness] ?? {};
  if (!(effort in map)) {
    throw new Error(`no ${harness} mapping for effort ${effort}`);
  }
  return map[effort];
}

export function mapTools(kit, harness, tools, role) {
  const map = kit.tools?.[harness] ?? {};
  const resolved = [];
  for (const tool of tools) {
    if (!(tool in map)) {
      throw new Error(`role ${role}: no ${harness} mapping for tool ${tool}`);
    }
    for (const name of map[tool]) {
      if (!resolved.includes(name)) resolved.push(name);
    }
  }
  if (resolved.length === 0) {
    throw new Error(`role ${role}: no ${harness} tools resolved`);
  }
  return resolved;
}

export function assemble(entries, preamble, role) {
  const lead =
    role.data.alwaysOn === false && !role.body.startsWith(briefOnlyLine)
      ? `${briefOnlyLine}\n\n`
      : "";
  return `${renderFrontmatter(entries)}\n${preamble}\n\n${lead}${role.body}\n`;
}
