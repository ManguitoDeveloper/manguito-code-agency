import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  makeHookWorld,
  parseOut,
  realCore,
} from "../helpers/hooks-fixture.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

const world = makeHookWorld();
const copy = makeTempDir("mca-core-copy-");
after(() => {
  world.cleanup();
  rmSync(copy, { recursive: true, force: true });
});

test("a payload copy without the conventional rules file still guards the shell", () => {
  const core = join(copy, "core");
  cpSync(realCore, core, { recursive: true });
  rmSync(join(core, "lib", "git", "commitlint-conventional.json"));
  const result = world.spawn(
    "claude",
    "pre-tool",
    world.fixture("claude", "pre-tool-bash", {
      tool_input: { command: "rm -rf ~" },
    }),
    { bin: join(core, "bin", "agency.mjs") },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    parseOut(result.stdout)?.hookSpecificOutput.permissionDecision,
    "deny",
  );
});
