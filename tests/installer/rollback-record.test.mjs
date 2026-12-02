import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { currentVersion } from "../../src/installer/engine.mjs";
import {
  clonePackage,
  makeWorld,
  repoRelease,
} from "../helpers/mca-fixture.mjs";

let world;
let original;

const quiet = ["init", "--yes", "--no-third-party"];

beforeEach(async () => {
  world = makeWorld();
  await world.mca(quiet);
  original = currentVersion(world.engine);
  const pkg = clonePackage(world.box, {
    version: "9.9.9",
    roleNote: "Note.",
    lists: [repoRelease],
  });
  await world.mca(["upgrade"], { packageRoot: pkg });
});

afterEach(() => world.cleanup());

const marker = () => join(world.engine, "engine.json");

test("MCA-65: installs are recorded in engine.json", () => {
  const { installedVersions } = JSON.parse(readFileSync(marker(), "utf8"));
  assert.deepEqual(installedVersions, [original, "9.9.9"].sort());
});

test("MCA-65: rollback names the target and stops when not confirmed", async () => {
  const result = await world.mca(["upgrade", "--rollback"], {
    confirm: async () => false,
  });
  assert.equal(result.code, 1);
  assert.match(result.out, new RegExp(`Roll back 9\\.9\\.9 -> `));
  assert.match(result.err, /ABORTED/);
  assert.equal(currentVersion(world.engine), "9.9.9");
});

test("MCA-65: --yes skips the confirmation", async () => {
  const result = await world.mca(["upgrade", "--rollback", "--yes"], {
    confirm: async () => false,
  });
  assert.equal(result.code, 0, result.err);
  assert.equal(currentVersion(world.engine), original);
});

test("MCA-65: the install record no longer decides what rollback may run", async () => {
  const body = JSON.parse(readFileSync(marker(), "utf8"));
  body.installedVersions = ["9.9.9"];
  writeFileSync(marker(), JSON.stringify(body));
  const result = await world.mca(["upgrade", "--rollback", "--yes"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(currentVersion(world.engine), original);
});
