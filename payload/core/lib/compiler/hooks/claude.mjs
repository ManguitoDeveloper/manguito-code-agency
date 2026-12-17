import * as adapter from "../../hooks/adapters/claude.mjs";
import { supportsOnFailure } from "../../doctor/claude-version.mjs";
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

const FAIL_CLOSED_EVENTS = new Set(["PreToolUse"]);

export function claudeHooks({ claudeVersion = null } = {}) {
  const hooks = {};
  for (const [harnessEvent, event] of Object.entries(adapter.events)) {
    const matcher = matcherFor(adapter, harnessEvent, event);
    const failClosed =
      FAIL_CLOSED_EVENTS.has(harnessEvent) && supportsOnFailure(claudeVersion);
    const group = {
      hooks: [
        execEntry(
          "node",
          claudeArgs(event),
          failClosed ? { onFailure: "block" } : {},
        ),
      ],
    };
    hooks[harnessEvent] = [matcher === null ? group : { matcher, ...group }];
  }
  return hooks;
}
