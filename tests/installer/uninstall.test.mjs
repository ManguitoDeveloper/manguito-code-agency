import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { onWindows } from "../helpers/platform.mjs";
import { editJson, fixtureText } from "../helpers/config-fixture.mjs";
import { SETTINGS, syncRules } from "../helpers/allow-rules.mjs";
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
    "AGENTS.md without trailing newline, CLAUDE.md and canonical JSON files",
    {
      "AGENTS.md": "# Rules\n\nnotes",
      "CLAUDE.md": "Personal\n\n\n",
      ".claude/settings.json":
        '{\n  "model": "opus",\n  "env": {\n    "A": "1"\n  }\n}\n',
      ".mcp.json":
        '{\n  "mcpServers": {\n    "mine": {\n      "command": "x"\n    }\n  }\n}\n',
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

test("--purge removes memory and state only; kit.json and overlay stay", async () => {
  await world.mca(quiet);
  world.box.write("ws/.agents/memory/entries/note.md", "remember");
  await world.mca(["uninstall", "--yes", "--purge"]);
  assert.deepEqual(
    KEPT.filter((rel) => !world.exists(rel)),
    [".agents/memory", ".agents/state"],
  );
  assert.equal(world.exists(".agents/kit.json"), true);
  assert.equal(world.exists(".agents/overlay/roles"), true);
});

test("a locally edited generated file is kept unless --force", async () => {
  await world.mca(quiet);
  const path = ".claude/agents/planner.md";
  const edited = `${world.read(path)}edited by hand\n`;
  world.box.write(`ws/${path}`, edited);
  const kept = await world.mca(["uninstall", "--yes"]);
  assert.match(
    kept.out,
    /Skipped \.claude\/agents\/planner\.md: edited, kept \(use --force\)/,
  );
  assert.equal(world.read(path), edited);
  assert.equal(world.exists(".agents/.backup"), false);
  assert.equal(world.exists(".claude/agents/explorer.md"), false);
});

test("MCA-58: --force moves an edited generated file aside instead of deleting it", async () => {
  await world.mca(quiet);
  const path = ".claude/agents/planner.md";
  const edited = `${world.read(path)}edited by hand\n`;
  world.box.write(`ws/${path}`, edited);
  const result = await world.mca(["uninstall", "--yes", "--force"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.exists(".claude"), false);
  const [stamp] = readdirSync(join(world.ws, ".agents", ".removed"));
  assert.equal(world.read(`.agents/.removed/${stamp}/${path}`), edited);
  assert.match(result.out, /moved to \.agents\/\.removed\//);
});

test("a link that is no longer the kit's is not removed", async () => {
  await world.mca(quiet);
  const link = join(world.ws, ".claude", "skills", "agency-plan");
  world.box.write("elsewhere/SKILL.md", "x");
  rmSync(link, { recursive: true });
  symlinkSync(world.box.path("elsewhere"), link);
  const result = await world.mca(["uninstall", "--yes"]);
  assert.match(
    result.out,
    onWindows
      ? /Skipped \.claude\/skills\/agency-plan: .*points outside the workspace/
      : /Skipped \.claude\/skills\/agency-plan: not a kit link/,
  );
  assert.equal(existsSync(join(link, "SKILL.md")), true);
});

test("uninstall --remove-engine refuses while another workspace still uses the engine", async () => {
  const other = world.addWorkspace("other");
  await world.mca(quiet);
  await world.mca(quiet, { cwd: other });
  const refused = await world.mca(["uninstall", "--yes", "--remove-engine"]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /ENGINE_IN_USE/);
  assert.match(refused.err, /other/);
  assert.equal(existsSync(world.engine), true);
  const last = await world.mca(["uninstall", "--yes", "--remove-engine"], {
    cwd: other,
  });
  assert.equal(last.code, 0, last.err);
  assert.equal(existsSync(world.engine), false);
});

test("uninstall --remove-engine outside a workspace removes an unused engine", async () => {
  await world.mca(quiet);
  await world.mca(["uninstall", "--yes"]);
  const result = await world.mca(["uninstall", "--yes", "--remove-engine"], {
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

test("a kept file stays tracked so a rerun with --force removes it", async () => {
  await world.mca(quiet);
  const path = ".claude/agents/planner.md";
  world.box.write(`ws/${path}`, `${world.read(path)}edited by hand\n`);
  const kept = await world.mca(["uninstall", "--yes"]);
  assert.match(kept.out, /rerun with --force/);
  assert.deepEqual(
    world.lock().entries.map((item) => item.path),
    [path],
  );
  const forced = await world.mca(["uninstall", "--yes", "--force"]);
  assert.equal(forced.code, 0, forced.err);
  assert.equal(world.exists(path), false);
  assert.equal(world.exists(".agents/kit.lock.json"), false);
  assert.equal(world.exists(".agents/.backup"), false);
});

test("a lost lock does not make uninstall restore the managed block", async () => {
  world.box.write("ws/AGENTS.md", "# Mine\n");
  const before = world.read("AGENTS.md");
  await world.mca(quiet);
  rmSync(join(world.ws, ".agents", "kit.lock.json"));
  await world.mca([...quiet, "--trust-kit-json"]);
  assert.match(world.read("AGENTS.md"), /agency:begin/);
  await world.mca(["uninstall", "--yes"]);
  assert.equal(world.read("AGENTS.md"), before);
});

test("a second uninstall after a clean one reports nothing to uninstall", async () => {
  await world.mca(quiet);
  await world.mca(["uninstall", "--yes"]);
  const again = await world.mca(["uninstall", "--yes"]);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /Nothing to uninstall\./);
});

test("uninstall without a lock refuses while any kit file remains", async () => {
  await world.mca(quiet);
  rmSync(join(world.ws, ".agents", "kit.lock.json"));
  const files = [".agents/core", ".agents/agents", ".agents/hooks.json"];
  for (const rel of files) rmSync(join(world.ws, rel), { recursive: true });
  const blocked = await world.mca(["uninstall", "--yes"]);
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /LOCK_MISSING/);
  for (const rel of ["AGENTS.md", "CLAUDE.md"]) {
    rmSync(join(world.ws, rel), { force: true });
  }
  const empty = await world.mca(["uninstall", "--yes"]);
  assert.equal(empty.code, 0, empty.err);
  assert.match(empty.out, /Nothing to uninstall\./);
});

test("MCA-56: uninstall accepts --engine as an alias of --engine-dir", async () => {
  await world.mca(quiet);
  const result = await world.mca(
    ["uninstall", "--yes", "--remove-engine", "--engine", world.engine],
    { env: {} },
  );
  assert.equal(result.code, 0, result.err);
  assert.equal(existsSync(join(world.engine, "current")), false);
});

test("MCA-56: --engine and --engine-dir may not name different folders", async () => {
  await world.mca(quiet);
  const result = await world.mca(
    ["uninstall", "--yes", "--engine", world.engine, "--engine-dir", world.ws],
    { env: {} },
  );
  assert.equal(result.code, 2, result.err);
  assert.match(result.err, /different folders/);
});

const ownedRules = ["WebSearch", "Bash(pnpm lint *)"];

const userSettings = [
  ["no settings file", null],
  [
    "user rules only",
    '{\n  "permissions": {\n    "allow": [\n      "Bash(mine)"\n    ]\n  }\n}\n',
  ],
  [
    "a user rule equal to a kit rule",
    '{\n  "permissions": {\n    "allow": [\n      "WebSearch"\n    ]\n  }\n}\n',
  ],
];

for (const [label, original] of userSettings) {
  test(`uninstall releases the kit's rules and restores the file byte for byte: ${label}`, async () => {
    if (original !== null)
      world.box.write("ws/.claude/settings.json", original);
    const before = snapshotTree(world.ws);
    await world.mca(quiet);
    syncRules(world, ownedRules);
    const result = await world.mca(["uninstall", "--yes"]);
    assert.equal(result.code, 0, result.err);
    const after = snapshotTree(world.ws, { skip: keptSkip });
    const expected = new Map([...before].filter(([rel]) => !keptSkip(rel)));
    after.delete(".agents");
    expected.delete(".agents");
    assert.deepEqual(after, expected);
  });
}

test("uninstall after the user edited the file removes only the kit's rules", async () => {
  await world.mca(quiet);
  syncRules(world, ownedRules);
  editJson(world, SETTINGS, (settings) => {
    settings.permissions.allow.unshift("Bash(mine)", "WebSearch");
    settings.model = "opus";
  });
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 0, result.err);
  const settings = world.json(SETTINGS);
  assert.deepEqual(settings.permissions.allow, ["Bash(mine)", "WebSearch"]);
  assert.equal(settings.model, "opus");
});
