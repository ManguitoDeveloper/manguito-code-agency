import * as adapter from "../../hooks/adapters/antigravity.mjs";
import { commandEntry, matcherFor } from "./shared.mjs";

export const antigravityGroupPrefix = "agency-";

export function antigravityCommand(event) {
  return `node ./core/bin/agency.mjs hook --harness antigravity --event ${event}`;
}

export function antigravityHooks() {
  const groups = {};
  for (const [harnessEvent, event] of Object.entries(adapter.events)) {
    const matcher = matcherFor(adapter, harnessEvent, event);
    const entry = commandEntry(antigravityCommand(event));
    const name = `${antigravityGroupPrefix}${event}`;
    groups[name] ??= {};
    groups[name][harnessEvent] = [
      matcher === null ? entry : { matcher, hooks: [entry] },
    ];
  }
  return groups;
}
