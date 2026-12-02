import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { quiet } from "../helpers/e2e-fixture.mjs";
import { useWorlds } from "../helpers/e2e-lifecycle.mjs";

const open = useWorlds();

const remember = (world, dir, name) =>
  world.agency(
    [
      "memory",
      "add",
      "--name",
      name,
      "--description",
      `${name} fact`,
      "--type",
      "fact",
      "--body",
      `${name} body`,
    ],
    { cwd: dir },
  );

test("memory written in one workspace never shows up in another sharing the engine", () => {
  const world = open("empty-workspace");
  const other = world.addWorkspace("other");
  world.mca(quiet);
  world.mca(quiet, { cwd: other });
  assert.equal(remember(world, world.ws, "first-note").code, 0);
  assert.equal(remember(world, other, "second-note").code, 0);
  const listed = world.agency(["memory", "list"]);
  const listedOther = world.agency(["memory", "list"], { cwd: other });
  assert.match(listed.out, /first-note/);
  assert.doesNotMatch(listed.out, /second-note/);
  assert.match(listedOther.out, /second-note/);
  assert.doesNotMatch(listedOther.out, /first-note/);
  assert.deepEqual(readdirSync(join(world.ws, ".agents/memory/entries")), [
    "first-note.md",
  ]);
  assert.deepEqual(readdirSync(join(other, ".agents/memory/entries")), [
    "second-note.md",
  ]);
  assert.equal(existsSync(join(world.engine, "current", "memory")), false);
});
