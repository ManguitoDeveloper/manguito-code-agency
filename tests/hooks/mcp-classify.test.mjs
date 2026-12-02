import { test } from "node:test";
import assert from "node:assert/strict";
import * as claude from "../../payload/core/lib/hooks/adapters/claude.mjs";
import { makeHookWorld } from "../helpers/hooks-fixture.mjs";

const world = makeHookWorld();
const ws = world.workspace;

function classify(tool, input) {
  const event = claude.normalize(
    JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: `mcp__srv__${tool}`,
      tool_input: input,
      cwd: ws,
    }),
  );
  return { tool: event.tool, paths: event.paths };
}

const rows = [
  ["list_commits", { path: `${ws}/alpha/src/a.mjs` }, "read"],
  ["list_credits", { path: `${ws}/alpha/src/a.mjs` }, "read"],
  ["get_assets", { path: `${ws}/alpha/src/a.mjs` }, "read"],
  ["get_settings", { path: `${ws}/alpha/src/a.mjs` }, "read"],
  ["list_runs", { path: `${ws}/alpha/src/a.mjs` }, "read"],
  ["list_updates", { path: `${ws}/alpha/src/a.mjs` }, "read"],
  ["query", { file: `${ws}/.agents/kit.lock.json` }, "read"],
  ["get_make", { path: `${ws}/alpha/src/a.mjs` }, "write"],
  ["list_mk", { path: `${ws}/alpha/src/a.mjs` }, "write"],
  ["make_dir", { path: `${ws}/alpha/src/a.mjs` }, "write"],
  ["list_commit", { path: `${ws}/alpha/src/a.mjs` }, "write"],
  ["fetch_to_file", { path: `${ws}/alpha/src/a.mjs` }, "write"],
  ["lookup", { file: `${ws}/.agents/kit.lock.json` }, "write"],
  ["save_report", { file: `${ws}/.agents/kit.lock.json` }, "write"],
];

for (const [tool, input, expected] of rows) {
  test(`MCA-61/66: ${tool} ${JSON.stringify(Object.keys(input))} is a ${expected}`, () => {
    assert.equal(classify(tool, input).tool, expected);
  });
}

test("MCA-61: a text-only search names no path, so only the secret scan applies", () => {
  const found = classify("search_docs", { text: "hello" });
  assert.equal(found.tool, "write");
  assert.deepEqual(found.paths, []);
});
