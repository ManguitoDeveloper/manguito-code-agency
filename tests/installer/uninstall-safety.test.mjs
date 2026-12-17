import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { forgeLock } from "../helpers/lock-forge.mjs";
import { SHA_A, makeWorld } from "../helpers/mca-fixture.mjs";
import { renderJson } from "../../src/installer/json-merge.mjs";
import { sha256 } from "../../src/installer/manifest.mjs";
import { treeHash } from "../../payload/core/lib/digest.mjs";

let world;

const quiet = ["init", "--yes", "--no-third-party", "--no-permissions"];
const SETTINGS = ".claude/settings.json";
const MINE = ".claude/agents/my-own.md";
const REMOVED = ".agents/.removed";

beforeEach(async () => {
  world = makeWorld();
  await world.mca(quiet);
});

afterEach(() => world.cleanup());

function plant(rel, text) {
  mkdirSync(join(world.ws, rel, ".."), { recursive: true });
  writeFileSync(join(world.ws, rel), text);
}

function claimRole(hash) {
  forgeLock(world, (lock) =>
    lock.entries.push({
      path: MINE,
      mode: "created",
      sha256: hash,
      target: null,
      keys: null,
      prior: null,
      backup: null,
    }),
  );
}

const roleCases = [
  ["exact hash", ["uninstall", "--yes"], true],
  ["null hash", ["uninstall", "--yes"], false],
  ["null hash with --force", ["uninstall", "--yes", "--force"], false],
  ["exact hash with --force", ["uninstall", "--yes", "--force"], true],
];

for (const [label, argv, exact] of roleCases) {
  test(`MCA-46: a role file without the generated marker is never removed: ${label}`, async () => {
    plant(".agents/overlay/roles/my-own.md", "x\n");
    plant(MINE, "my private agent\n");
    claimRole(exact ? sha256(readFileSync(join(world.ws, MINE))) : null);
    const result = await world.mca(argv);
    assert.equal(result.code, 0, result.err);
    assert.equal(world.read(MINE), "my private agent\n");
    assert.match(
      result.out,
      /Skipped \.claude\/agents\/my-own\.md: not generated/,
    );
  });
}

function claimSkill(files) {
  forgeLock(world, (lock) =>
    lock.thirdParty.push({
      name: "my-skill",
      repo: "a/b",
      commit: SHA_A,
      license: "MIT",
      files,
    }),
  );
}

test("MCA-46: --force moves only the listed files aside and keeps the rest", async () => {
  plant(".agents/skills/my-skill/SKILL.md", "user skill\n");
  plant(".agents/skills/my-skill/notes.md", "more\n");
  claimSkill([".agents/skills/my-skill/SKILL.md"]);
  const result = await world.mca(["uninstall", "--yes", "--force"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.read(".agents/skills/my-skill/notes.md"), "more\n");
  assert.equal(world.exists(".agents/skills/my-skill/SKILL.md"), false);
  const [stamp] = readdirSync(join(world.ws, REMOVED));
  const moved = `${REMOVED}/${stamp}/.agents/skills/my-skill/SKILL.md`;
  assert.equal(world.read(moved), "user skill\n");
  assert.ok(result.out.includes(moved));
  assert.equal(world.exists(".agents/.backup"), false);
});

test("MCA-46: a forced copy removal moves the folder aside instead of deleting it", async () => {
  await world.mca(["uninstall", "--yes"]);
  await world.mca([...quiet, "--copy"]);
  plant(".agents/core/user-note.md", "keep me\n");
  const result = await world.mca(["uninstall", "--yes", "--force"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.exists(".agents/core"), false);
  const [stamp] = readdirSync(join(world.ws, REMOVED));
  assert.equal(
    world.read(`${REMOVED}/${stamp}/.agents/core/user-note.md`),
    "keep me\n",
  );
});

test("MCA-46: a user skill named like a kit skill is kept, and only moved aside under --force, when a copy entry claims it", async () => {
  plant(".agents/skills/agency-mine/SKILL.md", "user agency-named skill\n");
  forgeLock(world, (lock) =>
    lock.entries.push({
      path: ".agents/skills/agency-mine",
      mode: "copied",
      sha256: treeHash(join(world.ws, ".agents/skills/agency-mine")),
      target: null,
      keys: null,
      prior: null,
      backup: null,
    }),
  );
  const kept = await world.mca(["uninstall", "--yes"]);
  assert.equal(kept.code, 0, kept.err);
  assert.equal(world.exists(".agents/skills/agency-mine/SKILL.md"), true);
  const result = await world.mca(["uninstall", "--yes", "--force"]);
  assert.equal(result.code, 0, result.err);
  const [stamp] = readdirSync(join(world.ws, REMOVED));
  assert.equal(
    world.read(`${REMOVED}/${stamp}/.agents/skills/agency-mine/SKILL.md`),
    "user agency-named skill\n",
  );
});

const rawBackups = [
  ["duplicate keys", '{"a": 1, "a": 2}'],
  ["non-canonical spacing", '{ "a":2 }'],
];

for (const [label, raw] of rawBackups) {
  test(`MCA-51: the backup is never written back as raw bytes unless canonical: ${label}`, async () => {
    await world.mca(["uninstall", "--yes"]);
    world.box.write(`ws/${SETTINGS}`, renderJson({ a: 2 }));
    await world.mca(quiet);
    const backup = world.entry(SETTINGS).backup;
    writeFileSync(join(world.ws, backup), raw);
    const result = await world.mca(["uninstall", "--yes"]);
    assert.equal(result.code, 0, result.err);
    assert.equal(world.read(SETTINGS), renderJson({ a: 2 }));
  });
}

test("MCA-51: a canonical backup is restored byte for byte", async () => {
  await world.mca(["uninstall", "--yes"]);
  const original = renderJson({ a: 2, b: { c: [1, 2] } });
  world.box.write(`ws/${SETTINGS}`, original);
  await world.mca(quiet);
  const result = await world.mca(["uninstall", "--yes"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.read(SETTINGS), original);
  assert.equal(existsSync(join(world.ws, REMOVED)), false);
});
