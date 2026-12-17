import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeHookWorld, mcaBin, parseOut } from "../helpers/hooks-fixture.mjs";
import { LEGACY_CLI_FORWARD } from "../../payload/core/lib/legacy-names.mjs";

const agencyBin = join(dirname(mcaBin), "agency.mjs");
const world = makeHookWorld();
after(() => world.cleanup());

const bash = (command) =>
  world.fixture("claude", "pre-tool-bash", {
    cwd: world.workspace,
    tool_input: { command },
  });

const rows = [
  ["a force push to main", bash("git push --force origin main"), "deny"],
  ["a recursive remove of the kit core", bash("rm -rf .agents/core"), "deny"],
  ["a plain listing", bash("ls"), "pass"],
  [
    "a write into the kit core",
    world.fixture("claude", "pre-tool-write", {
      tool_input: {
        file_path: join(world.workspace, ".agents", "core", "x.mjs"),
        content: "x",
      },
    }),
    "deny",
  ],
];

test("agency.mjs is exactly the one-line forward", () => {
  assert.equal(readFileSync(agencyBin, "utf8"), LEGACY_CLI_FORWARD);
});

describe("the old agency.mjs forwards to mca.mjs", () => {
  for (const [name, stdin, expected] of rows) {
    test(`${name} gets the same verdict`, () => {
      const forwarded = world.spawn("claude", "pre-tool", stdin, {
        bin: agencyBin,
      });
      const direct = world.spawn("claude", "pre-tool", stdin);
      assert.equal(forwarded.status, direct.status);
      assert.equal(forwarded.stdout, direct.stdout);
      assert.equal(forwarded.stderr, direct.stderr);
      const decision =
        parseOut(forwarded.stdout)?.hookSpecificOutput.permissionDecision ??
        "pass";
      assert.equal(decision, expected);
    });
  }

  test("a failing command keeps its exit code and message", () => {
    const run = (bin) => world.spawn("claude", "no-such-event", "{}", { bin });
    const forwarded = run(agencyBin);
    const direct = run(mcaBin);
    assert.notEqual(direct.status, 0);
    assert.equal(forwarded.status, direct.status);
    assert.equal(forwarded.stderr, direct.stderr);
  });
});
