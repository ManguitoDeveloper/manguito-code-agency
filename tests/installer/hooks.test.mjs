import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { clonePackage, makeWorld } from "../helpers/mca-fixture.mjs";
import {
  editJson,
  fixtureJson,
  fixtureText,
  kitCommands,
  quiet,
} from "../helpers/config-fixture.mjs";

const claudeMarker = '.agents/core/bin/agency.mjs" hook';
const claudeEvents = [
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SessionStart",
];

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

function kitCounts(settings) {
  return claudeEvents.map(
    (event) => kitCommands(settings, event, claudeMarker).length,
  );
}

function runEngine(args, { cwd = world.ws, extraEnv = {}, input } = {}) {
  return spawnSync(args[0], args.slice(1), {
    cwd,
    input,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: world.home,
      MCA_ENGINE_HOME: world.engine,
      AGENCY_HOOKS_DIR: join(world.home, "queue"),
      ...extraEnv,
    },
  });
}

test("Claude hook entries are generated exactly", async () => {
  await world.mca(quiet);
  assert.deepEqual(
    world.json(".claude/settings.json").hooks,
    fixtureJson("claude-hooks.json"),
  );
});

test("Antigravity hooks.json is generated exactly and stays byte-stable across re-init and upgrade", async () => {
  await world.mca(quiet);
  assert.deepEqual(
    world.json(".agents/hooks.json"),
    fixtureJson("antigravity-hooks.json"),
  );
  const first = world.read(".agents/hooks.json");
  await world.mca(quiet);
  assert.equal(world.read(".agents/hooks.json"), first);
  const pkg = clonePackage(world.box, { version: "9.9.9" });
  const upgraded = await world.mca(["upgrade"], { packageRoot: pkg });
  assert.equal(upgraded.code, 0, upgraded.err);
  assert.equal(world.read(".agents/hooks.json"), first);
});

test("user hooks and keys survive; kit entries are added once and never duplicated", async () => {
  const mine = fixtureText("user-settings.json");
  world.box.write("ws/.claude/settings.json", mine);
  await world.mca(quiet);
  const merged = world.json(".claude/settings.json");
  assert.deepEqual(
    merged.hooks.Notification,
    JSON.parse(mine).hooks.Notification,
  );
  assert.deepEqual(
    merged.hooks.PreToolUse[0],
    JSON.parse(mine).hooks.PreToolUse[0],
  );
  assert.equal(merged.hooks.PreToolUse.length, 2);
  assert.deepEqual(kitCounts(merged), [1, 1, 1, 1, 1]);
  const settled = world.read(".claude/settings.json");
  await world.mca(quiet);
  await world.mca(["connectors", "on", "chrome-devtools"]);
  await world.mca(["connectors", "off", "chrome-devtools"]);
  assert.equal(world.read(".claude/settings.json"), settled);
});

test("a user entry added after install keeps its place and the kit entry stays single", async () => {
  await world.mca(quiet);
  editJson(world, ".claude/settings.json", (settings) => {
    settings.hooks.PreToolUse.push({
      hooks: [{ type: "command", command: "node ./late.mjs" }],
    });
  });
  await world.mca(quiet);
  const list = world.json(".claude/settings.json").hooks.PreToolUse;
  assert.equal(list.length, 2);
  assert.match(list[0].hooks[0].command, /--event pre-tool$/);
  assert.equal(list[1].hooks[0].command, "node ./late.mjs");
});

test("hooks.json keeps user groups and uninstall removes only the kit groups", async () => {
  const mine = fixtureText("user-hooks.json");
  world.box.write("ws/.agents/hooks.json", mine);
  await world.mca(quiet);
  const merged = world.json(".agents/hooks.json");
  assert.deepEqual(merged["mine-stop"], JSON.parse(mine)["mine-stop"]);
  assert.equal(Object.keys(merged).length, 6);
  await world.mca(["uninstall", "--yes"]);
  assert.equal(world.read(".agents/hooks.json"), mine);
});

test("uninstall removes kit hooks but keeps user edits made after install", async () => {
  await world.mca(quiet);
  editJson(world, ".claude/settings.json", (settings) => {
    settings.hooks.Notification = [
      { hooks: [{ type: "command", command: "x" }] },
    ];
    settings.model = "opus";
  });
  await world.mca(["uninstall", "--yes"]);
  assert.deepEqual(world.json(".claude/settings.json"), {
    hooks: { Notification: [{ hooks: [{ type: "command", command: "x" }] }] },
    model: "opus",
  });
});

test("doctor flags a missing kit hook entry in each harness config", async () => {
  await world.mca(quiet);
  const healthy = await world.mca(["doctor"]);
  assert.match(healthy.out, /^OK {3}hooks-claude:/m);
  assert.match(healthy.out, /^OK {3}hooks-antigravity:/m);
  editJson(world, ".claude/settings.json", (settings) => {
    delete settings.hooks.Stop;
  });
  editJson(world, ".agents/hooks.json", (hooks) => {
    delete hooks["agency-prompt"];
  });
  const broken = await world.mca(["doctor"]);
  assert.equal(broken.code, 1);
  assert.match(broken.out, /^FAIL hooks-claude:.*Stop/m);
  assert.match(
    broken.out,
    /^FAIL hooks-antigravity:.*agency-prompt\.PreInvocation/m,
  );
});

test("doctor flags a pre-tool matcher that lacks the mcp tools", async () => {
  await world.mca(quiet);
  editJson(world, ".claude/settings.json", (settings) => {
    const group = settings.hooks.PreToolUse[0];
    group.matcher = group.matcher.replace("|mcp__.*", "");
  });
  const broken = await world.mca(["doctor"]);
  assert.equal(broken.code, 1);
  assert.match(broken.out, /^FAIL hooks-claude:.*PreToolUse/m);
});

test("doctor flags a stale memory lock and an index older than its entries", async () => {
  await world.mca(quiet);
  world.box.write(
    "ws/.agents/memory/.lock",
    JSON.stringify({ pid: 1, host: "other", token: "t", createdAt: 0 }),
  );
  const stale = await world.mca(["doctor"]);
  assert.match(stale.out, /^WARN memory:.*stale .*\.lock/m);
  world.box.write(
    "ws/.agents/memory/entries/note.md",
    "---\nname: note\n---\n",
  );
  const older = await world.mca(["doctor"]);
  assert.match(older.out, /^WARN memory:.*MEMORY\.md is older/m);
});

test("agency.mjs doctor runs from the workspace without mca", async () => {
  await world.mca(quiet);
  const run = runEngine([
    process.execPath,
    ".agents/core/bin/agency.mjs",
    "doctor",
  ]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  for (const id of [
    "hooks-claude",
    "hooks-antigravity",
    "auto-memory",
    "memory",
    "links",
  ]) {
    assert.match(run.stdout, new RegExp(`^OK {3}${id}:`, "m"));
  }
  editJson(world, ".claude/settings.json", (settings) => {
    delete settings.hooks.SessionStart;
  });
  const broken = runEngine([
    process.execPath,
    ".agents/core/bin/agency.mjs",
    "doctor",
  ]);
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /^FAIL hooks-claude:.*SessionStart/m);
});

test("the generated Claude command denies a recorded force push to main", async () => {
  await world.mca(quiet);
  const [group] = world.json(".claude/settings.json").hooks.PreToolUse;
  const payload = fixtureText("claude-pre-tool-force-push.json").replaceAll(
    "__WS__",
    world.ws,
  );
  const run = runEngine(["sh", "-c", group.hooks[0].command], {
    extraEnv: { CLAUDE_PROJECT_DIR: world.ws },
    input: payload,
  });
  assert.equal(run.status, 0, run.stderr);
  const output = JSON.parse(run.stdout).hookSpecificOutput;
  assert.equal(output.permissionDecision, "deny");
  assert.equal(output.hookEventName, "PreToolUse");
});

test("the generated Antigravity command answers a clean event with an explicit allow", async () => {
  await world.mca(quiet);
  const hooks = world.json(".agents/hooks.json");
  const command = hooks["agency-pre-tool"].PreToolUse[0].hooks[0].command;
  const payload = fixtureText("antigravity-pre-tool-benign.json").replaceAll(
    "__WS__",
    world.ws,
  );
  const run = runEngine(["sh", "-c", command], {
    cwd: join(world.ws, ".agents"),
    input: payload,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { decision: "allow" });
});
