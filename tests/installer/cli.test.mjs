import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { makeWorld, repoRoot } from "../helpers/mca-fixture.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const quiet = ["init", "--yes", "--no-third-party"];

test("unknown commands are forwarded to the workspace's agency.mjs", async () => {
  await world.mca(quiet);
  const result = await world.mca(["sync"]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /unchanged AGENTS\.md/);
  assert.match(result.out, /AGENTS\.md block: \d+ bytes/);
});

test("forwarding works from a child repo folder and in copy mode", async () => {
  await world.mca([...quiet, "--copy"]);
  const result = await world.mca(["sync"], { cwd: `${world.ws}/alpha` });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /AGENTS\.md block/);
});

test("copy mode: .agents/core runs sync on its own", async () => {
  await world.mca([...quiet, "--copy"]);
  const script = `${world.ws}/.agents/core/bin/agency.mjs`;
  assert.equal(lstatSync(`${world.ws}/.agents/core`).isSymbolicLink(), false);
  assert.equal(existsSync(`${world.ws}/.agents/workspace`), false);
  const run = spawnSync(process.execPath, [script, "sync"], {
    cwd: world.ws,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /AGENTS\.md block: \d+ bytes/);
});

test("forwarding outside a workspace reports it", async () => {
  const result = await world.mca(["sync"], { cwd: world.box.root });
  assert.equal(result.code, 1);
  assert.match(result.err, /NOT_A_WORKSPACE/);
});

test("forwarded exit codes and usage errors pass through", async () => {
  await world.mca(quiet);
  const result = await world.mca(["bogus"]);
  assert.equal(result.code, 2);
  assert.match(result.err, /Usage: agency\.mjs sync/);
});

const usage = [
  ["no arguments", [], 2],
  ["help", ["help"], 0],
  ["an unknown option", ["init", "--nope"], 2],
  ["an unknown harness", ["init", "--harness", "cursor", "--yes"], 1],
];

for (const [label, argv, code] of usage) {
  test(`cli: ${label}`, async () => {
    const result = await world.mca(argv);
    assert.equal(result.code, code);
  });
}

test("--version prints the package version", async () => {
  const result = await world.mca(["--version"]);
  assert.equal(result.out, "0.0.0");
});

test("status and doctor outside a workspace report it", async () => {
  for (const command of ["status", "doctor"]) {
    const result = await world.mca([command], { cwd: world.box.root });
    assert.equal(result.code, 1);
    assert.match(result.err, /NOT_A_WORKSPACE/);
  }
});

test("the bin shim runs end to end as a real process", () => {
  const run = spawnSync(
    process.execPath,
    [`${repoRoot}/bin/mca.mjs`, "init", "--dry-run", "--no-third-party"],
    {
      cwd: world.ws,
      encoding: "utf8",
      env: { ...process.env, MCA_ENGINE_HOME: world.engine, PATH: "" },
    },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Dry run: nothing was written\./);
});
