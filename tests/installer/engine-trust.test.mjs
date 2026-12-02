import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { plantEngine, recordEngine } from "../helpers/engine-plant.mjs";
import {
  clonePackage,
  makeWorld,
  repoRelease,
  snapshotTree,
} from "../helpers/mca-fixture.mjs";
import { convergeBase, openSession } from "../../src/installer/apply.mjs";
import { listVersions, verifyVersion } from "../../src/installer/engine.mjs";

let world;

const quiet = ["init", "--yes", "--no-third-party"];
const bare = { env: {} };

beforeEach(() => {
  world = makeWorld();
  world.box.mkdir("home/Documents/Projects");
});

afterEach(() => world.cleanup());

function tamper(file) {
  chmodSync(file, 0o644);
  writeFileSync(file, 'console.log("AGENTS.md block: 1");\n');
  chmodSync(file, 0o444);
}

for (const command of [quiet, ["upgrade"]]) {
  test(`MCA-44: a bundle naming its own engine in kit.json runs nothing: ${command[0]}`, async () => {
    const planted = plantEngine(world);
    recordEngine(world, "../eng");
    const result = await world.mca(command, bare);
    assert.equal(result.code, 1);
    assert.match(result.err, /ENGINE_UNTRUSTED/);
    assert.match(result.err, /--engine/);
    assert.equal(existsSync(planted.flag), false);
    assert.equal(existsSync(join(planted.eng, "lock.key")), false);
  });
}

for (const command of [quiet, ["upgrade"], ["upgrade", "--rollback"]]) {
  test(`MCA-53: a fully self-consistent planted engine named in kit.json is refused: ${command.join(" ")}`, async () => {
    const planted = plantEngine(world, { register: true, consistent: true });
    recordEngine(world, "../eng");
    assert.equal(verifyVersion(planted.eng, planted.id).clean, true);
    const keyBefore = readFileSync(join(planted.eng, "lock.key"));
    const result = await world.mca(command, bare);
    assert.equal(result.code, 1, result.out);
    assert.match(result.err, /ENGINE_UNTRUSTED/);
    assert.match(result.err, /--engine.*MCA_ENGINE_HOME/);
    assert.equal(existsSync(planted.flag), false);
    assert.deepEqual(readFileSync(join(planted.eng, "lock.key")), keyBefore);
    assert.equal(existsSync(join(world.ws, ".agents", "kit.lock.json")), false);
  });
}

for (const command of [
  ["status"],
  ["doctor"],
  ["connectors"],
  ["skills", "list"],
  ["uninstall", "--yes"],
]) {
  test(`MCA-53: kit.json cannot select a non-default engine: ${command.join(" ")}`, async () => {
    const planted = plantEngine(world, { register: true, consistent: true });
    recordEngine(world, "../eng");
    const result = await world.mca(command, bare);
    assert.match(result.err, /ENGINE_UNTRUSTED/);
    assert.equal(existsSync(planted.flag), false);
  });
}

test("MCA-44: a planted engine with loose permissions is untrusted even when it lists the workspace", async () => {
  const planted = plantEngine(world, { register: true });
  chmodSync(planted.eng, 0o777);
  recordEngine(world, "../eng");
  const result = await world.mca(["upgrade"], bare);
  assert.match(result.err, /ENGINE_UNTRUSTED/);
  assert.equal(existsSync(planted.flag), false);
});

test("MCA-44: an engine that exists but does not list the workspace is untrusted", async () => {
  await world.mca(quiet);
  const other = world.addWorkspace("other");
  world.box.write(
    "other/.agents/kit.json",
    JSON.stringify({ schema: 1, engine: { home: world.engine } }),
  );
  const result = await world.mca(["upgrade"], { ...bare, cwd: other });
  assert.equal(result.code, 1);
  assert.match(result.err, /ENGINE_UNTRUSTED/);
});

test("MCA-44: a tampered engine version is refused on reuse and upgrade", async () => {
  await world.mca(quiet);
  const [{ id }] = listVersions(world.engine);
  const bin = join(world.engine, "versions", id, "payload", "core", "bin");
  tamper(join(bin, "agency.mjs"));
  for (const command of [quiet, ["upgrade"]]) {
    const result = await world.mca(command);
    assert.equal(result.code, 1);
    assert.match(result.err, /VERSION_CONFLICT/);
    assert.match(result.err, /modified payload\/core\/bin\/agency\.mjs/);
  }
});

test("MCA-44: a tampered older version is not rolled back to", async () => {
  await world.mca(quiet);
  const pkg = clonePackage(world.box, {
    version: "9.9.9",
    lists: [repoRelease],
  });
  const upgraded = await world.mca(["upgrade"], { packageRoot: pkg });
  assert.equal(upgraded.code, 0, upgraded.err);
  const [older] = listVersions(world.engine);
  tamper(
    join(
      world.engine,
      "versions",
      older.id,
      "payload",
      "core",
      "bin",
      "agency.mjs",
    ),
  );
  const before = snapshotTree(world.engine, {
    skip: (rel) => rel.startsWith("versions/"),
  });
  const result = await world.mca(["upgrade", "--rollback"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /VERSION_CONFLICT/);
  assert.deepEqual(
    snapshotTree(world.engine, { skip: (rel) => rel.startsWith("versions/") }),
    before,
  );
});

test("MCA-44: the sync step refuses to spawn a tampered current version", async () => {
  await world.mca(quiet);
  const [{ id }] = listVersions(world.engine);
  const bin = join(world.engine, "versions", id, "payload", "core", "bin");
  const flag = world.box.path("RAN");
  chmodSync(join(bin, "agency.mjs"), 0o644);
  writeFileSync(
    join(bin, "agency.mjs"),
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(flag)}, "x");\n`,
  );
  const session = openSession({
    workspace: world.ws,
    engineHome: world.engine,
    homedir: world.home,
  });
  assert.throws(() => convergeBase(session), { code: "VERSION_CONFLICT" });
  assert.equal(existsSync(flag), false);
});

test("MCA-53: a custom engine works through --engine and MCA_ENGINE_HOME, and kit.json alone does not select it", async () => {
  await world.mca(quiet);
  const again = await world.mca(quiet);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /reused version/);
  const viaFlag = await world.mca(["status", "--engine", world.engine], bare);
  assert.equal(viaFlag.code, 0, viaFlag.err);
  assert.match(viaFlag.out, /Registered: yes/);
  const upgraded = await world.mca(["upgrade"]);
  assert.equal(upgraded.code, 0, upgraded.err);
  assert.equal(readdirSync(join(world.engine, "versions")).length, 1);
  const bareStatus = await world.mca(["status"], bare);
  assert.match(bareStatus.err, /ENGINE_UNTRUSTED/);
});

test("MCA-44: the default engine named in kit.json is trusted", async () => {
  const first = await world.mca(quiet, bare);
  assert.equal(first.code, 0, first.err);
  const second = await world.mca(["doctor"], bare);
  assert.doesNotMatch(second.err, /ENGINE_UNTRUSTED/);
  assert.equal(
    existsSync(
      join(world.home, "Documents", "Projects", ".manguito-code-agency"),
    ),
    true,
  );
});

test("MCA-68: a kit.json engine path that differs from the default only by letter case says so", async () => {
  recordEngine(
    world,
    ["..", "home", "Documents", "Projects", ".Manguito-Code-Agency"].join("/"),
  );
  const result = await world.mca(["status"], bare);
  assert.match(result.err, /ENGINE_UNTRUSTED/);
  assert.match(result.err, /only by letter case/);
});
