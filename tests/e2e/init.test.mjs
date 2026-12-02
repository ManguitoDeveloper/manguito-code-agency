import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import {
  childSnapshots,
  quiet,
  skipGit,
  templatesDir,
  withoutKept,
} from "../helpers/e2e-fixture.mjs";
import { useWorlds } from "../helpers/e2e-lifecycle.mjs";
import { posixOnly } from "../helpers/platform.mjs";

const open = useWorlds();

const installable = [
  ["empty-workspace", quiet],
  ["claude-existing", quiet],
  ["antigravity-existing", quiet],
  ["mixed", quiet],
  ["copy-mode", [...quiet, "--copy"]],
];

for (const [template, argv] of installable) {
  test(`init snapshot of workspace and engine is reproducible: ${template}`, () => {
    const first = open(template);
    const second = open(template);
    assert.equal(first.mca(argv).code, 0);
    assert.equal(second.mca(argv).code, 0);
    assert.deepEqual(
      first.snapshotWorkspace({ skip: skipGit }),
      second.snapshotWorkspace({ skip: skipGit }),
    );
    assert.deepEqual(first.snapshotEngine(), second.snapshotEngine());
  });

  test(`a second init changes nothing: ${template}`, () => {
    const world = open(template);
    world.mca(argv);
    const workspace = world.snapshotWorkspace();
    const engine = world.snapshotEngine();
    const again = world.mca(argv);
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /No file changes\./);
    assert.deepEqual(world.snapshotWorkspace(), workspace);
    assert.deepEqual(world.snapshotEngine(), engine);
  });

  test(`child repos are byte-identical after init: ${template}`, () => {
    const world = open(template);
    const before = childSnapshots(world);
    assert.equal(world.mca(argv).code, 0);
    assert.deepEqual(childSnapshots(world), before);
  });
}

test(
  "the empty workspace gets the documented tree",
  posixOnly("the documented tree is the link layout; Windows copies the core"),
  () => {
    const world = open("empty-workspace");
    world.mca(quiet);
    const paths = [...world.snapshotWorkspace({ skip: skipGit }).keys()].filter(
      (path) => !path.startsWith(".agents/.backup"),
    );
    const golden = readFileSync(
      join(templatesDir, "golden", "empty-workspace.paths"),
      "utf8",
    )
      .split("\n")
      .filter(Boolean);
    assert.deepEqual(paths, golden);
  },
);

test("init keeps user content in existing Claude and Antigravity files", () => {
  const world = open("mixed");
  world.mca(quiet);
  assert.match(
    readFileSync(join(world.ws, "CLAUDE.md"), "utf8"),
    /Keep answers short\./,
  );
  assert.match(
    readFileSync(join(world.ws, "AGENTS.md"), "utf8"),
    /Prefer small commits\./,
  );
  const settings = world.readJson(join(world.ws, ".claude", "settings.json"));
  assert.equal(settings.model, "opus");
  assert.match(JSON.stringify(settings.hooks), /my-guard\.mjs/);
  assert.match(
    readFileSync(join(world.ws, ".agents", "hooks.json"), "utf8"),
    /my-stop\.mjs/,
  );
});

test("--copy installs real files instead of links", () => {
  const world = open("copy-mode");
  world.mca([...quiet, "--copy"]);
  const core = join(world.ws, ".agents", "core");
  assert.equal(lstatSync(core).isSymbolicLink(), false);
  assert.equal(existsSync(join(core, "bin", "agency.mjs")), true);
  const lock = world.readJson(join(world.ws, ".agents", "kit.lock.json"));
  assert.equal(
    lock.entries.find((e) => e.path === ".agents/core").mode,
    "copied",
  );
});

const refusals = [
  ["inside-repo", /inside the git work tree/],
  ["single-repo", /does not look like a workspace/],
];

for (const [template, message] of refusals) {
  test(`init refuses and writes nothing: ${template}`, () => {
    const world = open(template);
    const before = world.snapshotWorkspace();
    const result = world.mca(quiet);
    assert.notEqual(result.code, 0);
    assert.match(result.err, message);
    assert.deepEqual(world.snapshotWorkspace(), before);
    assert.equal(existsSync(world.engine), false);
    assert.deepEqual(readdirSync(world.home), []);
  });
}

const killBeforeLock = new URL(
  "../helpers/kill-before-lock.mjs",
  import.meta.url,
).href;

const killPoints = ["1", "2", "3", "4", "last"];

for (const [template, argv] of installable) {
  for (const point of killPoints) {
    test(`init killed at lock write ${point} recovers on a rerun and uninstalls byte for byte: ${template}`, () => {
      const world = open(template);
      const before = world.snapshotWorkspace();
      const children = childSnapshots(world);
      const killed = world.mca(argv, {
        nodeArgs: ["--import", killBeforeLock],
        extraEnv: { MCA_KILL_LOCK_WRITE: point },
      });
      if (process.platform === "win32") assert.notEqual(killed.code, 0);
      else assert.equal(killed.code, null, killed.err);
      assert.equal(world.mca(argv).code, 0);
      assert.equal(world.mca(["doctor"]).code, 0);
      const settled = world.snapshotWorkspace();
      assert.equal(world.mca(argv).code, 0);
      assert.deepEqual(world.snapshotWorkspace(), settled);
      assert.equal(world.mca(["uninstall", "--yes"]).code, 0);
      assert.deepEqual(
        withoutKept(world.snapshotWorkspace()),
        withoutKept(before),
      );
      assert.deepEqual(childSnapshots(world), children);
    });
  }
}
