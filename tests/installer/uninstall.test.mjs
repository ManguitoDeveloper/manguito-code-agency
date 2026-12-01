import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fixtureText } from "../helpers/config-fixture.mjs";
import { listWorkspaces } from "../../src/installer/engine.mjs";
import {
  KEPT,
  keptSkip,
  makeWorld,
  snapshotTree,
} from "../helpers/mca-fixture.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const quiet = ["init", "--yes", "--no-third-party"];

const preExisting = [
  [
    "user hooks, prior kit-key values and a user hooks.json",
    {
      ".claude/settings.json": fixtureText("user-settings.json"),
      ".agents/hooks.json": fixtureText("user-hooks.json"),
    },
  ],
  ["no pre-existing files", {}],
  [
    "AGENTS.md without trailing newline, CLAUDE.md and 4-space settings.json",
    {
      "AGENTS.md": "# Rules\n\nnotes",
      "CLAUDE.md": "Personal\n\n\n",
      ".claude/settings.json":
        '{\n    "model": "opus",\n    "env": {"A": "1"}\n}\n',
      ".mcp.json": '{"mcpServers":{"mine":{"command":"x"}}}',
    },
  ],
  [
    "comment-bearing settings.json and a same-name agent",
    {
      ".claude/settings.json": '{\n  // keep\n  "a": 1\n}\n',
      ".claude/agents/explorer.md": "mine\n",
      ".agents/skills/own/SKILL.md": "own skill\n",
    },
  ],
];

for (const [label, files] of preExisting) {
  test(`uninstall restores the workspace byte for byte: ${label}`, async () => {
    for (const [rel, content] of Object.entries(files))
      world.box.write(`ws/${rel}`, content);
    const before = snapshotTree(world.ws);
    await world.mca(quiet);
    world.box.write("ws/.agents/memory/entries/note.md", "remember");
    world.box.write("ws/.agents/state/plans/p.md", "plan");
    const result = await world.mca(["uninstall", "--yes"]);
    assert.equal(result.code, 0, result.err);
    const after = snapshotTree(world.ws, { skip: keptSkip });
    const expected = new Map([...before].filter(([rel]) => !keptSkip(rel)));
    after.delete(".agents");
    expected.delete(".agents");
    assert.deepEqual(after, expected);
    assert.equal(world.read(".agents/memory/entries/note.md"), "remember");
    assert.equal(world.read(".agents/state/plans/p.md"), "plan");
    assert.equal(world.exists(".agents/kit.json"), true);
    assert.equal(world.exists(".agents/overlay/roles"), true);
    assert.equal(world.exists(".agents/kit.lock.json"), false);
    assert.equal(world.exists(".agents/.backup"), false);
    assert.deepEqual(
      listWorkspaces({ engineHome: world.engine, homedir: world.home }),
      [],
    );
  });
}

test("--purge also removes kit.json, overlay, memory and state", async () => {
  await world.mca(quiet);
  world.box.write("ws/.agents/memory/entries/note.md", "remember");
  await world.mca(["uninstall", "--yes", "--purge"]);
  for (const rel of KEPT) assert.equal(world.exists(rel), false, rel);
  assert.equal(world.exists(".agents"), false);
});

test("a locally edited generated file is kept unless --force", async () => {
  await world.mca(quiet);
  const path = ".claude/agents/planner.md";
  world.box.write(`ws/${path}`, "edited by hand\n");
  const kept = await world.mca(["uninstall", "--yes"]);
  assert.match(
    kept.out,
    /Skipped \.claude\/agents\/planner\.md: edited, kept \(use --force\)/,
  );
  assert.equal(world.read(path), "edited by hand\n");
  assert.equal(world.exists(".agents/.backup"), false);
  assert.equal(world.exists(".claude/agents/explorer.md"), false);
});

test("--force removes edited generated files", async () => {
  await world.mca(quiet);
  world.box.write("ws/.claude/agents/planner.md", "edited by hand\n");
  await world.mca(["uninstall", "--yes", "--force"]);
  assert.equal(world.exists(".claude"), false);
});

test("a link that is no longer the kit's is not removed", async () => {
  await world.mca(quiet);
  const link = join(world.ws, ".claude", "skills", "agency-plan");
  world.box.write("elsewhere/SKILL.md", "x");
  rmSync(link);
  symlinkSync(world.box.path("elsewhere"), link);
  const result = await world.mca(["uninstall", "--yes"]);
  assert.match(
    result.out,
    /Skipped \.claude\/skills\/agency-plan: not a kit link/,
  );
  assert.equal(existsSync(join(link, "SKILL.md")), true);
});

test("uninstall --engine refuses while another workspace still uses the engine", async () => {
  const other = world.addWorkspace("other");
  await world.mca(quiet);
  await world.mca(quiet, { cwd: other });
  const refused = await world.mca(["uninstall", "--yes", "--engine"]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /ENGINE_IN_USE/);
  assert.match(refused.err, /other/);
  assert.equal(existsSync(world.engine), true);
  const last = await world.mca(["uninstall", "--yes", "--engine"], {
    cwd: other,
  });
  assert.equal(last.code, 0, last.err);
  assert.equal(existsSync(world.engine), false);
});

test("uninstall --engine outside a workspace removes an unused engine", async () => {
  await world.mca(quiet);
  await world.mca(["uninstall", "--yes"]);
  const result = await world.mca(["uninstall", "--yes", "--engine"], {
    cwd: world.box.root,
  });
  assert.equal(result.code, 0, result.err);
  assert.equal(existsSync(world.engine), false);
});

test("uninstall in a folder that was never installed is an error", async () => {
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /NOT_A_WORKSPACE/);
});
