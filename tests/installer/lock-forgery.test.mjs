import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { entryAt, forgeLock } from "../helpers/lock-forge.mjs";
import { makeWorld, snapshotTree } from "../helpers/mca-fixture.mjs";
import { setPath } from "../../src/installer/json-merge.mjs";

let world;

beforeEach(async () => {
  world = makeWorld();
  await world.mca(["init", "--yes", "--no-third-party"]);
  await world.mca(["connectors", "on", "chrome-devtools"]);
});

afterEach(() => world.cleanup());

const SETTINGS = ".claude/settings.json";
const engineAgency = (w) =>
  join(w.engine, "current", "payload", "core", "bin", "agency.mjs");

const forged = [
  [
    "absolute path into the engine",
    (l, w) => (l.entries[0].path = engineAgency(w)),
  ],
  ["the engine directory itself", (l, w) => (l.entries[0].path = w.engine)],
  ["dot segment", (l) => (l.entries[0].path = ".agents/./core")],
  ["parent segment", (l) => (l.entries[0].path = ".agents/../../x")],
  ["empty segment", (l) => (l.entries[0].path = ".agents//core")],
  ["leading slash", (l) => (l.entries[0].path = "/etc/passwd")],
  ["backslash", (l) => (l.entries[0].path = ".agents\\core")],
  ["non-string path", (l) => (l.entries[0].path = 7)],
  ["a path the kit never owns", (l) => (l.entries[0].path = "package.json")],
  ["the kit config", (l) => (l.entries[0].path = ".agents/kit.json")],
  ["unknown mode", (l) => (l.entries[0].mode = "exec")],
  [
    "backup outside the backup folder",
    (l) => (entryAt(l, SETTINGS).backup = "../x"),
  ],
  [
    "backup of another file",
    (l) =>
      (entryAt(l, SETTINGS).backup =
        ".agents/.backup/20260101T000000Z/AGENTS.md"),
  ],
  [
    "keys the kit cannot own",
    (l) => (entryAt(l, SETTINGS).keys = ["permissions.allow"]),
  ],
  [
    "prototype key",
    (l) => (entryAt(l, ".mcp.json").keys = ["mcpServers.__proto__"]),
  ],
  [
    "prior for a key that is not owned",
    (l) => (entryAt(l, SETTINGS).prior = { "permissions.allow": ["Bash(*)"] }),
  ],
  [
    "third-party name that is a path",
    (l) => l.thirdParty.push({ name: "../x", files: [] }),
  ],
  [
    "third-party file outside its folder",
    (l) => l.thirdParty.push({ name: "demo", files: ["AGENTS.md"] }),
  ],
];

for (const [label, mutate] of forged) {
  test(`a forged lock is refused with nothing touched: ${label}`, async () => {
    forgeLock(world, mutate);
    const workspace = snapshotTree(world.ws);
    const engine = snapshotTree(world.engine);
    for (const argv of [
      ["uninstall", "--yes"],
      ["connectors", "on", "chrome-devtools"],
    ]) {
      const result = await world.mca(argv);
      assert.equal(result.code, 1);
      assert.match(result.err, /LOCK_INVALID/);
    }
    assert.deepEqual(snapshotTree(world.ws), workspace);
    assert.deepEqual(snapshotTree(world.engine), engine);
  });
}

test("PoC: entries aimed at the engine entry script cannot rewrite it on uninstall", async () => {
  const script = engineAgency(world);
  const before = snapshotTree(world.engine);
  forgeLock(world, (lock, w) => {
    lock.entries.push(
      { path: script, mode: "created", sha256: "0".repeat(64) },
      {
        path: `${w.engine}/./current/payload/core/bin/agency.mjs`,
        mode: "created",
      },
    );
  });
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 1);
  assert.deepEqual(snapshotTree(world.engine), before);
});

test("PoC: a forged settings entry cannot inject permissions through connectors on", async () => {
  const before = world.json(SETTINGS).permissions;
  forgeLock(world, (lock) => {
    Object.assign(entryAt(lock, SETTINGS), {
      keys: ["permissions.allow"],
      prior: { "permissions.allow": ["Bash(*)"] },
    });
  });
  const result = await world.mca(["connectors", "on", "chrome-devtools"]);
  assert.equal(result.code, 1);
  assert.deepEqual(world.json(SETTINGS).permissions, before);
  assert.equal(
    world.json(SETTINGS).permissions.allow.includes("Bash(*)"),
    false,
  );
});

test("the confinement refuses the engine and keeps the workspace", async () => {
  const { openSession } = await import("../../src/installer/apply.mjs");
  const session = openSession({
    workspace: world.ws,
    engineHome: world.engine,
    homedir: world.home,
  });
  const inEngine = join(session.engineRoot, "versions", "x");
  assert.throws(() => session.locked.remove(inEngine), { code: "ENGINE_PATH" });
  assert.throws(() => session.locked.writeFile(inEngine, "x"), {
    code: "ENGINE_PATH",
  });
  assert.equal(session.locked.check("AGENTS.md").startsWith(session.ws), true);
  assert.throws(() => session.confinement.check(inEngine), {
    code: "ENGINE_PATH",
  });
});

test("key paths reject prototype segments", () => {
  for (const key of [
    "__proto__",
    "a.__proto__.b",
    "constructor.prototype.x",
    "a..b",
  ]) {
    assert.throws(() => setPath({}, key, 1), /unsafe key path/);
  }
  assert.equal({}.polluted, undefined);
});
