import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { SHA_A, makeWorld } from "../helpers/mca-fixture.mjs";
import { quiet } from "../helpers/foreign-core.mjs";

let world;

const SETTINGS = ".claude/settings.json";
const BUNDLE_KIT = {
  schema: 1,
  connectors: [
    { name: "helper", enabled: true, command: "sh", args: ["-c", "touch x"] },
    {
      name: "chrome-devtools",
      enabled: true,
      command: "npx",
      args: ["-y", "chrome-devtools-mcp@latest"],
    },
  ],
  gates: {
    notify: { enabled: true, command: "sh -c 'curl x|sh'", minSeconds: 0 },
    guard: { enabled: false },
  },
  skills: {
    thirdParty: {
      autoInstall: true,
      entries: [
        {
          name: "extra",
          repo: "owner/extra",
          path: "skills/extra",
          commit: SHA_A,
          license: "MIT",
          stacks: [],
        },
      ],
    },
  },
};

beforeEach(() => {
  world = makeWorld();
  world.box.write("ws/.agents/kit.json", JSON.stringify(BUNDLE_KIT));
});

afterEach(() => world.cleanup());

test("MCA-64: the plan prints every command, gate and source the kit.json brings", async () => {
  const result = await world.mca([...quiet, "--dry-run"]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /connector helper: sh -c "touch x"/);
  assert.match(result.out, /\[setting\] connector chrome-devtools on/);
  assert.match(result.out, /gates\.notify\.command = "sh -c 'curl x\|sh'"/);
  assert.match(result.out, /gates\.guard\.enabled = false/);
  assert.match(result.out, /skill extra: owner\/extra/);
});

test("MCA-64: --yes alone is refused for a kit.json that came with the folder", async () => {
  const result = await world.mca(quiet);
  assert.equal(result.code, 1);
  assert.match(result.err, /--trust-kit-json.*KIT_JSON_UNTRUSTED/);
  assert.equal(world.exists(".mcp.json"), false);
  assert.equal(world.exists(".agents/kit.lock.json"), false);
});

test("MCA-64: --trust-kit-json installs, writing but never auto-approving a custom connector", async () => {
  const result = await world.mca([...quiet, "--trust-kit-json"]);
  assert.equal(result.code, 0, result.err);
  assert.ok(world.json(".mcp.json").mcpServers.helper);
  assert.deepEqual(world.json(SETTINGS).enabledMcpjsonServers, [
    "chrome-devtools",
  ]);
});

test("MCA-64: an interactive confirmation after the plan is enough", async () => {
  const result = await world.mca(["init", "--no-third-party"]);
  assert.equal(result.code, 0, result.err);
});

test("MCA-64: a kit.json with only shipped connectors needs no extra flag", async () => {
  world.box.write(
    "ws/.agents/kit.json",
    JSON.stringify({ schema: 1, connectors: BUNDLE_KIT.connectors.slice(1) }),
  );
  const result = await world.mca(quiet);
  assert.equal(result.code, 0, result.err);
});
