import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { plantCore, quiet, removedCores } from "../helpers/foreign-core.mjs";
import { onWindows } from "../helpers/platform.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const cases = [];
for (const mode of [[], ["--copy"]]) {
  for (const shape of ["folder", "symlink"]) cases.push([mode, shape]);
}

for (const [mode, shape] of cases) {
  const label = `${mode[0] ?? "--link"} ${shape}`;

  test(`MCA-63: init refuses a bundle-shipped core and writes no hooks: ${label}`, async () => {
    const planted = plantCore(world, shape);
    const result = await world.mca([...quiet, ...mode]);
    assert.equal(result.code, 1);
    assert.match(result.err, /CORE_FOREIGN/);
    for (const rel of [".mcp.json", ".claude/settings.json", "AGENTS.md"]) {
      assert.equal(world.exists(rel), false, rel);
    }
    assert.equal(world.exists(".agents/kit.lock.json"), false);
    assert.equal(planted.ran(), false);
  });

  test(`MCA-63: --force moves the bundle core aside and installs the kit core: ${label}`, async () => {
    const planted = plantCore(world, shape);
    const result = await world.mca([...quiet, ...mode, "--force"]);
    assert.equal(result.code, 0, result.err);
    assert.equal(removedCores(world).length, 1);
    assert.equal(world.exists(".agents/.removed"), true);
    const kind = lstatSync(join(world.ws, ".agents", "core"));
    assert.equal(kind.isSymbolicLink(), mode.length === 0 && !onWindows);
    const doctor = await world.mca(["doctor"]);
    assert.equal(doctor.code, 0, doctor.out);
    assert.equal(planted.ran(), false);
  });

  test(`MCA-63: a dry run reports the refusal without writing: ${label}`, async () => {
    plantCore(world, shape);
    const result = await world.mca([...quiet, ...mode, "--dry-run"]);
    assert.equal(result.code, 1);
    assert.match(result.err, /CORE_FOREIGN/);
    assert.equal(world.exists(".agents/kit.json"), false);
  });
}

test("MCA-63: forward runs the engine's core, never the workspace path", async () => {
  await world.mca(quiet);
  rmSync(join(world.ws, ".agents", "core"), { recursive: true });
  const planted = plantCore(world, "folder");
  const result = await world.mca(["sync"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(planted.ran(), false);
});

test("MCA-63: doctor fails when .agents/core is not the engine's core", async () => {
  await world.mca(quiet);
  rmSync(join(world.ws, ".agents", "core"), { recursive: true });
  plantCore(world, "symlink");
  const result = await world.mca(["doctor"]);
  assert.equal(result.code, 1);
  assert.match(result.out, /fail.*core/i);
  assert.equal(
    realpathSync.native(join(world.ws, ".agents", "core")).includes("outside"),
    true,
  );
});
