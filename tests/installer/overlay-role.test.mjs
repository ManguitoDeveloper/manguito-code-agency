import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeWorld } from "../helpers/mca-fixture.mjs";

let world;

const quiet = ["init", "--yes", "--no-third-party"];
const OVERLAY = ".agents/overlay/roles/myrole.md";
const ROLE = ".claude/agents/myrole.md";
const ROLE_TEXT =
  "---\nname: myrole\ndescription: team role\ntier: fast\neffort: low\naccess: read-only\nalwaysOn: false\ntools: [read]\n---\n\nRead only.\n";

beforeEach(async () => {
  world = makeWorld();
  world.box.write(`ws/${OVERLAY}`, ROLE_TEXT);
  const init = await world.mca([...quiet, "--trust-kit-json"]);
  assert.equal(init.code, 0, init.err);
  assert.ok(world.entry(ROLE));
  rmSync(join(world.ws, OVERLAY));
});

afterEach(() => world.cleanup());

test("MCA-54: deleting an overlay role does not brick the install record", async () => {
  const status = await world.mca(["status"]);
  assert.equal(status.code, 0, status.out);
  const upgrade = await world.mca(["upgrade"]);
  assert.equal(upgrade.code, 0, upgrade.out + upgrade.err);
  assert.doesNotMatch(upgrade.out + upgrade.err, /LOCK_INVALID/);
});

test("MCA-54: uninstall removes the stale generated role file", async () => {
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.exists(ROLE), false);
});

test("MCA-54: uninstall keeps a role file that lost the generated marker", async () => {
  writeFileSync(join(world.ws, ROLE), "mine now\n");
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.read(ROLE), "mine now\n");
});

test("a reserved overlay role name fails init and names the overlay file", async () => {
  const fresh = makeWorld();
  fresh.box.write(
    "ws/.agents/overlay/roles/research.md",
    ROLE_TEXT.replace(/myrole/g, "research"),
  );
  const result = await fresh.mca([...quiet, "--trust-kit-json"]);
  assert.equal(result.code, 1);
  assert.equal(fresh.exists(".agents/kit.lock.json"), false);
  assert.match(result.err, /\.agents\/overlay\/roles\/research\.md/);
  fresh.cleanup();
});
