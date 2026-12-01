import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { makeWorld, snapshotTree } from "../helpers/mca-fixture.mjs";

let world;

beforeEach(async () => {
  world = makeWorld();
  await world.mca(["init", "--yes", "--no-third-party"]);
});

afterEach(() => world.cleanup());

test("chrome-devtools is present but disabled by default: no .mcp.json, empty enabled list", () => {
  assert.equal(world.exists(".mcp.json"), false);
  const kit = world.json(".agents/kit.json");
  assert.equal(kit.connectors[0].name, "chrome-devtools");
  assert.equal(kit.connectors[0].enabled, false);
  assert.deepEqual(
    world.json(".claude/settings.json").enabledMcpjsonServers,
    [],
  );
});

test("connectors on writes the server and enables it; off removes it again", async () => {
  const on = await world.mca(["connectors", "on", "chrome-devtools"]);
  assert.equal(on.code, 0, on.err);
  assert.deepEqual(world.json(".mcp.json"), {
    mcpServers: {
      "chrome-devtools": {
        command: "npx",
        args: ["-y", "chrome-devtools-mcp@latest"],
      },
    },
  });
  assert.deepEqual(world.json(".claude/settings.json").enabledMcpjsonServers, [
    "chrome-devtools",
  ]);
  assert.equal(world.json(".agents/kit.json").connectors[0].enabled, true);
  assert.equal(world.entry(".mcp.json").mode, "created");
  assert.deepEqual(world.entry(".mcp.json").keys, [
    "mcpServers.chrome-devtools",
  ]);
  const again = await world.mca(["connectors", "on", "chrome-devtools"]);
  assert.match(again.out, /No file changes\./);
  const off = await world.mca(["connectors", "off", "chrome-devtools"]);
  assert.equal(off.code, 0);
  assert.equal(world.exists(".mcp.json"), false);
  assert.equal(world.entry(".mcp.json"), undefined);
  assert.deepEqual(
    world.json(".claude/settings.json").enabledMcpjsonServers,
    [],
  );
  assert.equal(world.json(".agents/kit.json").connectors[0].enabled, false);
});

test("a pre-existing .mcp.json keeps the user's servers across on and off", async () => {
  const mine = `${JSON.stringify({ mcpServers: { mine: { command: "x", args: [] } } }, null, 2)}\n`;
  world.box.write("ws/.mcp.json", mine);
  await world.mca(["connectors", "on", "chrome-devtools"]);
  const merged = world.json(".mcp.json");
  assert.deepEqual(Object.keys(merged.mcpServers), ["mine", "chrome-devtools"]);
  assert.equal(world.entry(".mcp.json").mode, "merged");
  await world.mca(["connectors", "off", "chrome-devtools"]);
  assert.deepEqual(world.json(".mcp.json"), JSON.parse(mine));
});

test("user entries in enabledMcpjsonServers survive toggling", async () => {
  const settings = world.json(".claude/settings.json");
  settings.enabledMcpjsonServers = ["mine"];
  world.box.write(
    "ws/.claude/settings.json",
    `${JSON.stringify(settings, null, 2)}\n`,
  );
  await world.mca(["connectors", "on", "chrome-devtools"]);
  assert.deepEqual(world.json(".claude/settings.json").enabledMcpjsonServers, [
    "mine",
    "chrome-devtools",
  ]);
  await world.mca(["connectors", "off", "chrome-devtools"]);
  assert.deepEqual(world.json(".claude/settings.json").enabledMcpjsonServers, [
    "mine",
  ]);
});

test("an unknown connector is rejected and nothing changes", async () => {
  const before = snapshotTree(world.ws);
  const result = await world.mca(["connectors", "on", "nope"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /CONNECTOR_UNKNOWN/);
  assert.deepEqual(snapshotTree(world.ws), before);
});

test("connectors list shows state and bad usage exits 2", async () => {
  const list = await world.mca(["connectors"]);
  assert.match(list.out, /chrome-devtools: off/);
  const bad = await world.mca(["connectors", "toggle", "x"]);
  assert.equal(bad.code, 2);
});
