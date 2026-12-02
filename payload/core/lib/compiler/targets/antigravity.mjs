import { antigravityHooks } from "../hooks/antigravity.mjs";
import {
  assemble,
  generatedBy,
  mapEffort,
  mapTier,
  mapTools,
} from "./shared.mjs";

export const id = "antigravity";

const preamble =
  "Harness: Antigravity. Spawn a specialist with `invoke_subagent` (`TypeName` is the role name) and a complete, self-contained brief; coordinate with `send_message` and `manage_task`. Search by running `rg`, `find` or `git grep` through `run_command`. Use only the tools this file lists.";

export function rolePath(name) {
  return `.agents/agents/${name}/agent.md`;
}

export function renderRole(role, config) {
  const { data } = role;
  const model = mapTier(config, id, data.tier);
  const effort = mapEffort(config, id, data.effort);
  const entries = { name: role.name, description: data.description };
  if (model) entries.model = model;
  if (effort) entries.effort = effort;
  entries.mainAgent = true;
  entries.subagent = true;
  entries.tools = mapTools(config, id, data.tools, role.name);
  entries["generated-by"] = generatedBy;
  return {
    path: rolePath(role.name),
    content: assemble(entries, preamble, role),
  };
}

export function renderHooks() {
  return antigravityHooks();
}

export function entrypoints() {
  return { files: [], links: [".agents/agents"] };
}
