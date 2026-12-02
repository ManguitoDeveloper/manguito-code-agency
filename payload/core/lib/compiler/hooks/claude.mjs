import * as adapter from "../../hooks/adapters/claude.mjs";
import { execEntry, matcherFor } from "./shared.mjs";

const SCRIPT = ".agents/core/bin/agency.mjs";

export const claudeHookMarker = {
  shellForm: `${SCRIPT}" hook`,
  script: SCRIPT,
};

export function claudeArgs(event) {
  return [
    `\${CLAUDE_PROJECT_DIR}/${SCRIPT}`,
    "hook",
    "--harness",
    "claude",
    "--event",
    event,
  ];
}

export function claudeHooks() {
  const hooks = {};
  for (const [harnessEvent, event] of Object.entries(adapter.events)) {
    const matcher = matcherFor(adapter, harnessEvent, event);
    const group = { hooks: [execEntry("node", claudeArgs(event))] };
    hooks[harnessEvent] = [matcher === null ? group : { matcher, ...group }];
  }
  return hooks;
}
