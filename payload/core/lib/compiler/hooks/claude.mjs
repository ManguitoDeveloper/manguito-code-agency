import * as adapter from "../../hooks/adapters/claude.mjs";
import { commandEntry, matcherFor } from "./shared.mjs";

export const claudeHookMarker = '.agents/core/bin/agency.mjs" hook';

export function claudeCommand(event) {
  return `node "$CLAUDE_PROJECT_DIR/.agents/core/bin/agency.mjs" hook --harness claude --event ${event}`;
}

export function claudeHooks() {
  const hooks = {};
  for (const [harnessEvent, event] of Object.entries(adapter.events)) {
    const matcher = matcherFor(adapter, harnessEvent, event);
    const group = { hooks: [commandEntry(claudeCommand(event))] };
    hooks[harnessEvent] = [matcher === null ? group : { matcher, ...group }];
  }
  return hooks;
}
