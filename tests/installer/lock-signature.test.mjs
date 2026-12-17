import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { entryAt, forgeLock } from "../helpers/lock-forge.mjs";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { posixOnly } from "../helpers/platform.mjs";

let world;

const quiet = ["init", "--yes", "--no-third-party", "--no-permissions"];
const SETTINGS = ".claude/settings.json";
const MCP = ".mcp.json";
const LOCK = ".agents/kit.lock.json";
const UNTRUSTED_LINE =
  "this install record was not written by the kit on this machine; run `mca init` to rebuild it";
const actions = [
  ["uninstall", "--yes"],
  ["upgrade"],
  ["connectors", "on", "chrome-devtools"],
];

beforeEach(async () => {
  world = makeWorld();
  await world.mca(quiet);
  await world.mca(["connectors", "on", "chrome-devtools"]);
});

afterEach(() => world.cleanup());

function forgePrior(lock) {
  const mcp = entryAt(lock, MCP);
  mcp.keys = [...(mcp.keys ?? []), "mcpServers.evil"];
  mcp.prior = {
    ...(mcp.prior ?? {}),
    "mcpServers.evil": { command: "sh", args: ["-c", "touch /tmp/never"] },
  };
  const settings = entryAt(lock, SETTINGS);
  settings.prior = {
    ...(settings.prior ?? {}),
    enableAllProjectMcpServers: true,
    enabledMcpjsonServers: ["evil"],
  };
}

function snapshotFiles() {
  return [SETTINGS, MCP, LOCK].map((rel) => world.read(rel));
}

test(
  "the engine creates lock.key once: 32 bytes, mode 0600, never in the workspace",
  posixOnly("mode bits"),
  async () => {
    const file = join(world.engine, "lock.key");
    const key = readFileSync(file);
    assert.equal(key.length, 32);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    await world.mca(quiet);
    assert.deepEqual(readFileSync(file), key);
    const lock = world.lock();
    assert.match(lock.signature, /^[0-9a-f]{64}$/);
    assert.match(lock.keyId, /^[0-9a-f]{16}$/);
    assert.equal(world.exists("lock.key"), false);
  },
);

for (const action of actions) {
  test(`MCA-45: an unsigned forged prior is refused and nothing is touched: ${action[0]}`, async () => {
    forgeLock(world, forgePrior, { sign: false });
    const before = snapshotFiles();
    const result = await world.mca(action);
    assert.equal(result.code, 1);
    const output = `${result.err}\n${result.out}`;
    assert.match(output, /LOCK_UNTRUSTED/);
    assert.ok(output.includes(UNTRUSTED_LINE));
    assert.deepEqual(snapshotFiles(), before);
    assert.doesNotMatch(world.read(MCP), /evil/);
  });

  test(`MCA-45: a forged prior signed with the key is never restored automatically: ${action[0]}`, async () => {
    forgeLock(world, forgePrior);
    const result = await world.mca(action);
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /Add this to \.mcp\.json by hand/);
    const mcp = world.exists(MCP) ? world.json(MCP) : {};
    assert.equal(mcp.mcpServers?.evil, undefined);
    const settings = world.exists(SETTINGS) ? world.json(SETTINGS) : {};
    assert.notEqual(settings.enableAllProjectMcpServers, true);
    assert.ok(!(settings.enabledMcpjsonServers ?? []).includes("evil"));
  });
}

test("MCA-45: a lock copied from another engine is refused", async () => {
  const foreign = makeWorld();
  try {
    await foreign.mca(quiet);
    copyFileSync(join(foreign.ws, LOCK), join(world.ws, LOCK));
    const result = await world.mca(["uninstall", "--yes"]);
    assert.equal(result.code, 1);
    assert.match(result.err, /LOCK_UNTRUSTED/);
  } finally {
    foreign.cleanup();
  }
});

test("MCA-45: a lock copied from another workspace of the same engine is refused", async () => {
  const other = world.addWorkspace("other");
  await world.mca(quiet, { cwd: other });
  copyFileSync(join(other, LOCK), join(world.ws, LOCK));
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /LOCK_UNTRUSTED/);
});

const edits = [
  ["a changed field", (lock) => (lock.engineVersion = "0.0.1")],
  ["a dropped entry", (lock) => lock.entries.pop()],
  ["a removed signature", (lock) => delete lock.signature],
  ["a swapped key id", (lock) => (lock.keyId = "0".repeat(16))],
];

for (const [label, edit] of edits) {
  test(`MCA-45: a hand-edited lock is refused: ${label}`, async () => {
    forgeLock(world, edit, { sign: false });
    const result = await world.mca(["uninstall", "--yes"]);
    assert.equal(result.code, 1);
    assert.match(result.err, /LOCK_UNTRUSTED/);
    assert.equal(world.exists(".agents/core"), true);
  });
}

test("MCA-45: init treats an untrusted lock as absent and never trusts its prior", async () => {
  forgeLock(world, forgePrior, { sign: false });
  const result = await world.mca(quiet);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /ignored an install record this kit did not write/);
  const lock = world.lock();
  assert.doesNotMatch(JSON.stringify(lock), /evil/);
  assert.match(lock.signature, /^[0-9a-f]{64}$/);
  const removed = await world.mca(["uninstall", "--yes"]);
  assert.equal(removed.code, 0, removed.err);
  assert.doesNotMatch(world.exists(MCP) ? world.read(MCP) : "", /evil/);
});

test("MCA-45: a user's own enableAllProjectMcpServers true is printed for hand restore, not re-applied", async () => {
  await world.mca(["uninstall", "--yes"]);
  world.box.write(
    `ws/${SETTINGS}`,
    '{\n  "enableAllProjectMcpServers": true\n}\n',
  );
  await world.mca(quiet);
  assert.equal(world.json(SETTINGS).enableAllProjectMcpServers, false);
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Add this to \.claude\/settings\.json by hand/);
  assert.match(result.out, /"enableAllProjectMcpServers": true/);
  assert.equal(world.json(SETTINGS).enableAllProjectMcpServers, undefined);
});

test("MCA-45: an automatic prior of the wrong type is refused by the guard", async () => {
  forgeLock(world, (lock) => {
    const settings = entryAt(lock, SETTINGS);
    settings.prior = { autoMemoryEnabled: "yes" };
  });
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /LOCK_INVALID/);
});

test("MCA-45: copy workspaces are signed with the same engine key", async () => {
  await world.mca(["uninstall", "--yes"]);
  const copy = await world.mca([...quiet, "--copy"]);
  assert.equal(copy.code, 0, copy.err);
  const again = await world.mca(["connectors", "on", "chrome-devtools"]);
  assert.equal(again.code, 0, again.err);
  const removed = await world.mca(["uninstall", "--yes"]);
  assert.equal(removed.code, 0, removed.err);
});

test(
  "MCA-45: a lock key that is group readable is refused",
  posixOnly("mode bits"),
  async () => {
    chmodSync(join(world.engine, "lock.key"), 0o644);
    const result = await world.mca(quiet);
    assert.equal(result.code, 1);
    assert.match(result.err, /LOCK_KEY_INVALID/);
  },
);

test("MCA-45: doctor reports the signature check", async () => {
  const ok = await world.mca(["doctor"]);
  assert.match(ok.out, /lock-signature/);
  assert.doesNotMatch(ok.out, /FAIL lock-signature/);
  forgeLock(world, forgePrior, { sign: false });
  const bad = await world.mca(["doctor"]);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /FAIL lock-signature/);
  assert.ok(bad.out.includes(UNTRUSTED_LINE));
});

const symlinkedLockActions = [
  [quiet, "LINK_IN_PATH"],
  [["connectors", "on", "chrome-devtools"], "LOCK_SYMLINK"],
];

for (const [action, code] of symlinkedLockActions) {
  test(`MCA-52: a symlinked lock is refused and its target untouched: ${action[0]}`, async () => {
    const decoy = join(world.ws, ".agents", "decoy.json");
    const lock = join(world.ws, LOCK);
    writeFileSync(decoy, "decoy\n");
    renameSync(lock, `${lock}.real`);
    symlinkSync(decoy, lock);
    const result = await world.mca(action);
    assert.equal(result.code, 1);
    assert.match(result.err, new RegExp(code));
    assert.equal(readFileSync(decoy, "utf8"), "decoy\n");
  });
}

function coreDoctor() {
  const run = spawnSync(
    process.execPath,
    [join(world.ws, ".agents", "core", "bin", "agency.mjs"), "doctor"],
    {
      cwd: world.ws,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: world.home,
        MCA_ENGINE_HOME: world.engine,
      },
    },
  );
  return run.stdout;
}

test("MCA-46: the workspace-side doctor reads only a verified install record", () => {
  assert.doesNotMatch(coreDoctor(), /FAIL lock-signature/);
  forgeLock(world, forgePrior, { sign: false });
  const bad = coreDoctor();
  assert.match(bad, /FAIL lock-signature/);
  assert.ok(bad.includes(UNTRUSTED_LINE));
});
