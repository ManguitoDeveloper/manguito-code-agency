import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childSnapshots, quiet, withoutKept } from "../helpers/e2e-fixture.mjs";
import { useWorlds } from "../helpers/e2e-lifecycle.mjs";

const open = useWorlds();

const roundTrips = [
  ["empty-workspace", quiet],
  ["claude-existing", quiet],
  ["antigravity-existing", quiet],
  ["mixed", quiet],
  ["copy-mode", [...quiet, "--copy"]],
];

for (const [template, argv] of roundTrips) {
  test(`uninstall restores the template byte for byte and spares the child repos: ${template}`, () => {
    const world = open(template);
    const before = world.snapshotWorkspace();
    const children = childSnapshots(world);
    assert.equal(world.mca(argv).code, 0);
    assert.deepEqual(childSnapshots(world), children);
    const result = world.mca(["uninstall", "--yes"]);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(
      withoutKept(world.snapshotWorkspace()),
      withoutKept(before),
    );
    assert.deepEqual(childSnapshots(world), children);
    assert.equal(existsSync(join(world.ws, ".agents", "kit.json")), true);
    assert.equal(existsSync(join(world.ws, ".agents", "kit.lock.json")), false);
  });
}

test("uninstalling one workspace keeps the engine another workspace still uses", () => {
  const world = open("empty-workspace");
  const other = world.addWorkspace("other");
  world.mca(quiet);
  world.mca(quiet, { cwd: other });
  const result = world.mca(["uninstall", "--yes", "--remove-engine"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /ENGINE_IN_USE/);
  assert.equal(existsSync(join(world.ws, ".agents", "kit.lock.json")), false);
  assert.equal(existsSync(join(world.engine, "current")), true);
  const registry = world.readJson(join(world.engine, "workspaces.json"));
  assert.deepEqual(
    registry.workspaces.map((entry) => entry.path),
    [other],
  );
  assert.equal(existsSync(join(other, ".agents", "kit.lock.json")), true);
  assert.equal(
    readFileSync(join(other, ".claude", "agents", "planner.md"), "utf8")
      .length > 0,
    true,
  );
});

test("the last workspace uninstalled with --remove-engine removes the engine", () => {
  const world = open("empty-workspace");
  world.mca(quiet);
  const result = world.mca(["uninstall", "--yes", "--remove-engine"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(existsSync(join(world.engine, "current")), false);
});

test("a kept edited file is removed by a rerun with --force", () => {
  const world = open("claude-existing");
  world.mca(quiet);
  const planner = join(world.ws, ".claude", "agents", "planner.md");
  writeFileSync(planner, `${readFileSync(planner, "utf8")}edited by hand\n`);
  const kept = world.mca(["uninstall", "--yes"]);
  assert.equal(kept.code, 0, kept.err);
  assert.equal(existsSync(planner), true);
  const forced = world.mca(["uninstall", "--yes", "--force"]);
  assert.equal(forced.code, 0, forced.err);
  assert.equal(existsSync(planner), false);
  assert.equal(existsSync(join(world.ws, ".agents", "kit.lock.json")), false);
});
