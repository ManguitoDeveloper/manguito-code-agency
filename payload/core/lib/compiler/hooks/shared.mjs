export const HOOK_TIMEOUT_SECONDS = 5;

export const HOOK_SCRIPT = ".agents/core/bin/mca.mjs";

export const toolEvents = new Set(["PreToolUse", "PostToolUse"]);

export const matcherKinds = {
  "pre-tool": ["write", "edit", "shell", "ask"],
  "post-tool": ["write", "edit"],
};

export function matcherFor(adapter, harnessEvent, event) {
  if (!toolEvents.has(harnessEvent)) return null;
  return [
    ...adapter.toolsFor(matcherKinds[event]),
    ...(adapter.matcherExtras?.[event] ?? []),
  ].join("|");
}

export function commandEntry(command) {
  return { type: "command", command, timeout: HOOK_TIMEOUT_SECONDS };
}

export function execEntry(command, args, { onFailure } = {}) {
  const entry = {
    type: "command",
    command,
    args,
    timeout: HOOK_TIMEOUT_SECONDS,
  };
  if (onFailure !== undefined) entry.onFailure = onFailure;
  return entry;
}
