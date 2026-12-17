import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { quiet, snapshot, withoutKept } from "../helpers/e2e-fixture.mjs";
import { useWorlds } from "../helpers/e2e-lifecycle.mjs";

const open = useWorlds();
const plain = [...quiet, "--no-permissions"];

function assertCleanUninstall(world, ws, expected) {
  const result = world.mca(["uninstall", "--yes"], { cwd: ws });
  assert.equal(result.code, 0, result.err);
  const left = withoutKept(snapshot(ws, { normalize: world.normalize() }));
  assert.deepEqual(left, expected);
}

test("MCA-55: a moved symlink workspace is rebuilt by init and uninstalls clean", () => {
  const world = open("empty-workspace");
  const clean = withoutKept(world.snapshotWorkspace());
  assert.equal(world.mca(plain).code, 0);
  mkdirSync(join(world.box.root, "deeper"));
  const moved = join(world.box.root, "deeper", "moved");
  renameSync(world.ws, moved);
  const again = world.mca(plain, { cwd: moved });
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /Skipped/);
  const registry = world.readJson(join(world.engine, "workspaces.json"));
  assert.deepEqual(
    registry.workspaces.map((entry) => entry.path),
    [moved],
  );
  assertCleanUninstall(world, moved, clean);
});

test("MCA-55: a copy-mode workspace is rebuilt after the lock key is lost", () => {
  const world = open("empty-workspace");
  const clean = withoutKept(world.snapshotWorkspace());
  const copy = [...plain, "--copy"];
  assert.equal(world.mca(copy).code, 0);
  rmSync(join(world.engine, "lock.key"));
  const again = world.mca(copy);
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /Skipped/);
  assert.match(again.out, /ignored an install record/);
  assertCleanUninstall(world, world.ws, clean);
});
