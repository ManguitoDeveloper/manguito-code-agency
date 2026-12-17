import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { currentVersion, listVersions } from "../../src/installer/engine.mjs";
import {
  clonePackage,
  diagramFiles,
  fakeFetcher,
  makeWorld,
  repoRelease,
  writeWebRepo,
} from "../helpers/mca-fixture.mjs";
import { escapeRegExp } from "../helpers/platform.mjs";
import { ALLOW, SETTINGS, allowOf } from "../helpers/allow-rules.mjs";
import { releasesKitItems } from "../../src/installer/upgrade.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const quiet = ["init", "--yes", "--no-third-party"];
const plannerPath = ".claude/agents/planner.md";
const explorerPath = ".claude/agents/explorer.md";

const markerRelease = () =>
  clonePackage(world.box, {
    lists: [repoRelease],
    version: "9.9.9",
    roleNote: "Upgrade marker line.",
  });

test("upgrade installs the new version and re-syncs; locally edited files get a .new", async () => {
  await world.mca(quiet);
  const pristine = world.read(explorerPath);
  world.box.write(
    `ws/${plannerPath}`,
    `${world.read(plannerPath)}\nmy tweak\n`,
  );
  const edited = world.read(plannerPath);
  const pkg = markerRelease();
  const result = await world.mca(["upgrade"], { packageRoot: pkg });
  assert.equal(result.code, 0, result.err);
  assert.equal(currentVersion(world.engine), "9.9.9");
  assert.equal(world.lock().engineVersion, "9.9.9");
  assert.match(world.read(explorerPath), /Upgrade marker line\./);
  assert.notEqual(world.read(explorerPath), pristine);
  assert.match(
    world.read(".agents/agents/explorer/agent.md"),
    /Upgrade marker line\./,
  );
  assert.equal(world.read(plannerPath), edited);
  assert.equal(world.exists(`.agents/.upgrade/${plannerPath}.new`), false);
});

test("a locally edited file whose role changed upstream is kept and the new text goes to .upgrade", async () => {
  await world.mca(quiet);
  world.box.write(
    `ws/${explorerPath}`,
    `${world.read(explorerPath)}\nmy tweak\n`,
  );
  const edited = world.read(explorerPath);
  const pkg = markerRelease();
  const result = await world.mca(["upgrade"], { packageRoot: pkg });
  assert.equal(result.code, 0, result.err);
  assert.equal(world.read(explorerPath), edited);
  assert.match(result.out, /Conflict \.claude\/agents\/explorer\.md/);
  const proposed = world.read(`.agents/.upgrade/${explorerPath}.new`);
  assert.match(proposed, /Upgrade marker line\./);
  assert.doesNotMatch(proposed, /my tweak/);
  assert.match(
    world.read(".agents/agents/explorer/agent.md"),
    /Upgrade marker line\./,
  );
});

test("upgrade is a no-op when the running package is already installed", async () => {
  await world.mca(quiet);
  const result = await world.mca(["upgrade"]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /already on/);
  assert.match(result.out, /No file changes\./);
});

test("two workspaces sharing one engine are upgraded together; stale registry entries are reported", async () => {
  const other = world.addWorkspace("other");
  const third = world.addWorkspace("gone");
  await world.mca(quiet);
  await world.mca(quiet, { cwd: other });
  await world.mca(quiet, { cwd: third });
  rmSync(`${third}/.agents/kit.json`);
  const pkg = markerRelease();
  const result = await world.mca(["upgrade"], { packageRoot: pkg });
  assert.equal(result.code, 0, result.err);
  assert.match(
    result.out,
    new RegExp(`Workspace ${escapeRegExp(other)}: synced`),
  );
  assert.match(
    result.out,
    new RegExp(`Workspace ${escapeRegExp(third)}: invalid`),
  );
  for (const dir of [world.ws, other]) {
    const text = readFileSync(`${dir}/.claude/agents/explorer.md`, "utf8");
    assert.match(text, /Upgrade marker line\./);
  }
  assert.equal(
    JSON.parse(readFileSync(`${other}/.agents/kit.lock.json`, "utf8"))
      .engineVersion,
    "9.9.9",
  );
  const links = listVersions(world.engine).map((v) => v.id);
  assert.equal(links.length, 2);
});

test("upgrade --rollback flips current back and re-syncs every workspace", async () => {
  await world.mca(quiet);
  const original = world.lock().engineVersion;
  const pkg = markerRelease();
  await world.mca(["upgrade"], { packageRoot: pkg });
  const result = await world.mca(["upgrade", "--rollback"]);
  assert.equal(result.code, 0, result.err);
  assert.match(
    result.out,
    new RegExp(`Rolled back 9\\.9\\.9 -> ${original.replace("+", "\\+")}`),
  );
  assert.equal(currentVersion(world.engine), original);
  assert.doesNotMatch(world.read(explorerPath), /Upgrade marker line\./);
  assert.equal(world.lock().engineVersion, original);
  const again = await world.mca(["upgrade", "--rollback"]);
  assert.equal(again.code, 1);
  assert.match(again.err, /NO_PREVIOUS_VERSION/);
});

test("copy-mode links are refreshed on upgrade", async () => {
  await world.mca([...quiet, "--copy"]);
  const pkg = markerRelease();
  const note = `${pkg}/payload/core/rules/extra-note.md`;
  writeFileSync(note, "# Extra\n");
  const result = await world.mca(["upgrade"], { packageRoot: pkg });
  assert.equal(result.code, 0, result.err);
  assert.equal(
    readFileSync(`${world.ws}/.agents/core/rules/extra-note.md`, "utf8"),
    "# Extra\n",
  );
  assert.equal(world.entry(".agents/core").mode, "copied");
});

test("copy mode: a retired skill copy is removed when clean and kept with a conflict when edited", async () => {
  await world.mca([...quiet, "--copy"]);
  const edited = ".agents/skills/agency-plan";
  const clean = ".agents/skills/agency-ship";
  world.box.write(
    `ws/${edited}/SKILL.md`,
    `${world.read(`${edited}/SKILL.md`)}\nmy tweak\n`,
  );
  const pkg = clonePackage(world.box, {
    lists: [repoRelease],
    version: "9.9.9",
  });
  rmSync(`${pkg}/payload/skills/agency-plan`, { recursive: true });
  rmSync(`${pkg}/payload/skills/agency-ship`, { recursive: true });
  const result = await world.mca(["upgrade"], { packageRoot: pkg });
  assert.equal(result.code, 0, result.err);
  assert.match(world.read(`${edited}/SKILL.md`), /my tweak/);
  assert.equal(world.exists(clean), false);
  assert.match(
    result.out,
    /Conflict \.agents\/skills\/agency-plan: edited locally and no longer shipped/,
  );
});

for (const [label, prepare, shown] of [
  ["a workspace without the default skill gets a note", async () => {}, true],
  [
    "a workspace that has it gets none",
    async () => {
      await world.mca(["update", "--yes"], {
        fetcher: fakeFetcher({ files: diagramFiles() }),
      });
    },
    false,
  ],
]) {
  test(`upgrade: ${label}`, async () => {
    await world.mca(quiet);
    await prepare();
    const result = await world.mca(["upgrade"], {
      packageRoot: markerRelease(),
    });
    assert.equal(result.code, 0, result.err);
    assert.equal(
      result.out.includes(
        "Note: New default skill diagram-design; run mca update there",
      ),
      shown,
      result.out,
    );
  });
}

for (const [label, prepare, shown] of [
  ["a web repo without the stack skills gets a note", writeWebRepo, true],
  ["a workspace without a repo gets none", () => {}, false],
]) {
  test(`upgrade: ${label}`, async () => {
    await world.mca(quiet);
    prepare(world.box);
    const fetcher = fakeFetcher({ offline: true });
    const result = await world.mca(["upgrade"], {
      packageRoot: markerRelease(),
      fetcher,
    });
    assert.equal(result.code, 0, result.err);
    assert.equal(
      result.out.includes(
        "Note: New skill for your stack design-taste-frontend-v1; run mca update there",
      ),
      shown,
      result.out,
    );
    assert.equal(fetcher.calls.fetch.length, 0);
    assert.equal(fetcher.calls.head.length, 0);
  });
}

const versionRows = [
  ["0.2.2", true],
  ["0.2.2+abc123", true],
  ["0.1.0", true],
  ["0.2.3", false],
  ["0.2.3+abc123", false],
  ["0.2.10", false],
  ["0.3.0", false],
  ["1.0.0", false],
  ["0.2", true],
  ["0.2.x", true],
  ["", true],
];

for (const [version, expected] of versionRows) {
  test(`rollback to "${version}" ${expected ? "releases" : "keeps"} the kit's rules`, () => {
    assert.equal(releasesKitItems(version), expected);
  });
}

test("a forward upgrade keeps the kit's rules and a rollback below 0.2.3 releases them", async () => {
  world.box.write(
    "ws/.claude/settings.json",
    `${JSON.stringify({ permissions: { allow: ["Bash(mine)"] } }, null, 2)}\n`,
  );
  const legacy = {
    version: "0.2.2",
    dir: clonePackage(world.box, { lists: [], version: "0.2.2" }),
  };
  await world.mca(quiet, { packageRoot: legacy.dir });
  const kitRules = allowOf(world).slice(1);
  assert.ok(kitRules.length > 0);
  const next = clonePackage(world.box, {
    lists: [legacy],
    version: "9.9.9",
    roleNote: "Upgrade marker line.",
  });
  const forward = await world.mca(["upgrade"], { packageRoot: next });
  assert.equal(forward.code, 0, forward.err);
  assert.deepEqual(allowOf(world), ["Bash(mine)", ...kitRules]);
  assert.deepEqual(world.entry(SETTINGS).items, { [ALLOW]: kitRules });
  const back = await world.mca(["upgrade", "--rollback", "--yes"], {
    packageRoot: next,
  });
  assert.equal(back.code, 0, back.err);
  assert.deepEqual(allowOf(world), ["Bash(mine)"]);
  assert.equal(world.entry(SETTINGS).items, undefined);
  assert.match(back.out + back.err, /removed kit permission rule/);
});
