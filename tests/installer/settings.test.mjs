import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import {
  ALLOW,
  SETTINGS,
  allowOf,
  syncRules,
} from "../helpers/allow-rules.mjs";
import { editJson, fixtureText, quiet } from "../helpers/config-fixture.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

test("a fresh install turns Claude auto memory off and project MCP servers off", async () => {
  await world.mca(quiet);
  const settings = world.json(".claude/settings.json");
  assert.equal(settings.autoMemoryEnabled, false);
  assert.equal(settings.enableAllProjectMcpServers, false);
  assert.deepEqual(settings.enabledMcpjsonServers, []);
});

test("prior values of kit-owned keys go to the lock and come back byte for byte on uninstall", async () => {
  const mine = fixtureText("user-settings.json");
  world.box.write("ws/.claude/settings.json", mine);
  await world.mca(quiet);
  assert.deepEqual(world.entry(".claude/settings.json").prior, {
    autoMemoryEnabled: true,
    enabledMcpjsonServers: ["mine"],
  });
  const settings = world.json(".claude/settings.json");
  assert.equal(settings.autoMemoryEnabled, false);
  assert.equal(settings.enableAllProjectMcpServers, false);
  await world.mca(["uninstall", "--yes"]);
  assert.equal(world.read(".claude/settings.json"), mine);
});

test("prior values are restored in place when the user edited the file after install", async () => {
  world.box.write(
    "ws/.claude/settings.json",
    fixtureText("user-settings.json"),
  );
  await world.mca(quiet);
  editJson(world, ".claude/settings.json", (settings) => {
    settings.model = "sonnet";
  });
  await world.mca(["uninstall", "--yes"]);
  const restored = world.json(".claude/settings.json");
  assert.equal(restored.autoMemoryEnabled, true);
  assert.equal(restored.enableAllProjectMcpServers, undefined);
  assert.deepEqual(restored.enabledMcpjsonServers, ["mine"]);
  assert.equal(restored.model, "sonnet");
  assert.equal(restored.hooks.PreToolUse.length, 1);
});

test("switching memory.claudeAutoMemory to on releases the key and prints the prior value for hand restore", async () => {
  world.box.write(
    "ws/.claude/settings.json",
    fixtureText("user-settings.json"),
  );
  await world.mca(quiet);
  editJson(world, ".agents/kit.json", (kit) => {
    kit.memory = { claudeAutoMemory: "on" };
  });
  const switched = await world.mca(quiet);
  assert.equal(
    world.json(".claude/settings.json").autoMemoryEnabled,
    undefined,
  );
  assert.match(switched.out, /Add this to \.claude\/settings\.json by hand/);
  assert.match(switched.out, /"autoMemoryEnabled": true/);
  const doctor = await world.mca(["doctor"]);
  assert.doesNotMatch(doctor.out, /auto-memory/);
});

test("doctor flags auto memory that is not off", async () => {
  await world.mca(quiet);
  editJson(world, ".claude/settings.json", (settings) => {
    settings.autoMemoryEnabled = true;
  });
  const doctor = await world.mca(["doctor"]);
  assert.match(doctor.out, /^WARN auto-memory:/m);
});

test("disabling the Claude harness strips its hooks and settings on the next init", async () => {
  await world.mca(quiet);
  editJson(world, ".agents/kit.json", (kit) => {
    kit.harnesses.claude.enabled = false;
  });
  await world.mca([...quiet, "--trust-kit-json"]);
  assert.equal(world.exists(".claude/settings.json"), false);
  assert.equal(world.exists(".mcp.json"), false);
  assert.equal(world.exists(".agents/hooks.json"), true);
});

const RULES = ["WebSearch", "Bash(pnpm lint *)"];

test("kit rules are appended after the user's and recorded in the lock", async () => {
  world.box.write(
    "ws/.claude/settings.json",
    `${JSON.stringify({ permissions: { allow: ["Bash(mine)"] } }, null, 2)}\n`,
  );
  await world.mca(quiet);
  syncRules(world, RULES);
  assert.deepEqual(allowOf(world), ["Bash(mine)", ...RULES]);
  const entry = world.entry(SETTINGS);
  assert.deepEqual(entry.items, { [ALLOW]: RULES });
  assert.equal(entry.declined, undefined);
});

test("a rule the user had first is not recorded", async () => {
  world.box.write(
    "ws/.claude/settings.json",
    `${JSON.stringify({ permissions: { allow: ["WebSearch"] } }, null, 2)}\n`,
  );
  await world.mca(quiet);
  syncRules(world, RULES);
  assert.deepEqual(allowOf(world), ["WebSearch", "Bash(pnpm lint *)"]);
  assert.deepEqual(world.entry(SETTINGS).items, {
    [ALLOW]: ["Bash(pnpm lint *)"],
  });
});

test("a rule the user deletes is declined and never added again", async () => {
  await world.mca(quiet);
  syncRules(world, RULES);
  editJson(world, SETTINGS, (settings) => {
    settings.permissions.allow = settings.permissions.allow.filter(
      (rule) => rule !== "WebSearch",
    );
  });
  syncRules(world, RULES);
  syncRules(world, RULES);
  assert.deepEqual(allowOf(world), ["Bash(pnpm lint *)"]);
  const entry = world.entry(SETTINGS);
  assert.deepEqual(entry.items, { [ALLOW]: ["Bash(pnpm lint *)"] });
  assert.deepEqual(entry.declined, { [ALLOW]: ["WebSearch"] });
});

test("an empty rule list removes the kit rules and keeps the user's", async () => {
  await world.mca(quiet);
  syncRules(world, RULES);
  editJson(world, SETTINGS, (settings) => {
    settings.permissions.allow.unshift("Bash(mine)");
  });
  const session = syncRules(world, []);
  assert.deepEqual(allowOf(world), ["Bash(mine)"]);
  assert.equal(world.entry(SETTINGS).items, undefined);
  assert.deepEqual(session.report.notices, [
    `removed kit permission rule from ${SETTINGS}: WebSearch`,
    `removed kit permission rule from ${SETTINGS}: Bash(pnpm lint *)`,
  ]);
});

test("rules do not appear when the permissions answer is no", async () => {
  await world.mca([...quiet, "--no-permissions"]);
  assert.equal(world.json(SETTINGS).permissions, undefined);
  assert.equal(world.entry(SETTINGS).items, undefined);
});
