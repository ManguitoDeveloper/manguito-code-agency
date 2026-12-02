import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { quiet } from "../helpers/e2e-fixture.mjs";
import { repoRelease } from "../helpers/mca-fixture.mjs";
import { useWorlds } from "../helpers/e2e-lifecycle.mjs";

const open = useWorlds();
const explorer = join(".claude", "agents", "explorer.md");
const marker = /Upgrade marker line\./;

function upgradedPackage(world) {
  const pkg = world.clonePackage({
    version: "9.9.9",
    lists: [repoRelease],
    roleNote: "Upgrade marker line.",
  });
  return join(pkg, "bin", "mca.mjs");
}

function lockVersion(dir) {
  return JSON.parse(readFileSync(join(dir, ".agents", "kit.lock.json"), "utf8"))
    .engineVersion;
}

test("upgrade flips current and re-syncs every registered workspace", () => {
  const world = open("empty-workspace");
  const other = world.addWorkspace("other");
  world.mca(quiet);
  world.mca(quiet, { cwd: other });
  const original = world.versionId();
  const result = world.mca(["upgrade"], { bin: upgradedPackage(world) });
  assert.equal(result.code, 0, result.err);
  assert.equal(world.versionId(), "9.9.9");
  assert.notEqual(world.versionId(), original);
  for (const dir of [world.ws, other]) {
    assert.match(readFileSync(join(dir, explorer), "utf8"), marker);
    assert.equal(lockVersion(dir), "9.9.9");
  }
});

test("upgrade keeps a locally edited generated file and writes the proposal to .new", () => {
  const world = open("empty-workspace");
  world.mca(quiet);
  const target = join(world.ws, explorer);
  writeFileSync(target, `${readFileSync(target, "utf8")}\nmy tweak\n`);
  const edited = readFileSync(target, "utf8");
  const result = world.mca(["upgrade"], { bin: upgradedPackage(world) });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Conflict \.claude\/agents\/explorer\.md/);
  assert.equal(readFileSync(target, "utf8"), edited);
  const proposal = join(world.ws, ".agents", ".upgrade", `${explorer}.new`);
  assert.equal(existsSync(proposal), true);
  assert.match(readFileSync(proposal, "utf8"), marker);
  assert.doesNotMatch(readFileSync(proposal, "utf8"), /my tweak/);
});

test("upgrade --rollback flips current back and re-syncs the workspaces", () => {
  const world = open("empty-workspace");
  const other = world.addWorkspace("other");
  world.mca(quiet);
  world.mca(quiet, { cwd: other });
  const original = world.versionId();
  world.mca(["upgrade"], { bin: upgradedPackage(world) });
  const result = world.mca(["upgrade", "--rollback", "--yes"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.versionId(), original);
  for (const dir of [world.ws, other]) {
    assert.doesNotMatch(readFileSync(join(dir, explorer), "utf8"), marker);
    assert.equal(lockVersion(dir), original);
  }
});
