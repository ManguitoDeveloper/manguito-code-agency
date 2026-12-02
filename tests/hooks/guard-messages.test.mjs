import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  guardDriver,
  makeHookWorld,
  parseOut,
} from "../helpers/hooks-fixture.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const { mcp } = guardDriver(world);

function reason(path) {
  const out = parseOut(
    world.run(
      "claude",
      "pre-tool",
      world.fixture("claude", "pre-tool-write", {
        tool_input: { file_path: path, content: "x" },
      }),
    ),
  );
  return out?.hookSpecificOutput.permissionDecisionReason ?? "";
}

for (const rel of [
  ".mcp.json",
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".agents/kit.json",
  ".agents/hooks.json",
]) {
  test(`MCA-60: ${rel} points to mca connectors and manual editing`, () => {
    assert.match(
      reason(`${ws}/${rel}`),
      /The kit manages this file\. Change connectors with `mca connectors on\|off`, or edit it yourself outside the agent session\./,
    );
  });
}

for (const rel of [".agents/core/bin/agency.mjs", ".agents/kit.lock.json"]) {
  test(`MCA-60: ${rel} keeps the engine message`, () => {
    assert.match(
      reason(`${ws}/${rel}`),
      /Change the overlay or run an upgrade/,
    );
  });
}

test("MCA-67: the moved-aside folder is protected", () => {
  assert.match(
    reason(`${ws}/.agents/.removed/20260101T000000Z/core/bin/agency.mjs`),
    /read-only/,
  );
});

test("MCA-66: a read-named tool's file argument is not writable, a write-named one is refused", () => {
  const locked = `${ws}/.agents/kit.lock.json`;
  assert.equal(mcp("mcp__srv__query", { file: locked }), "pass");
  assert.equal(mcp("mcp__srv__lookup", { file: locked }), "deny");
  assert.equal(mcp("mcp__srv__save_report", { file: locked }), "deny");
});
