import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  catalogFiles,
  fakeFetcher,
  makeWorld,
} from "../helpers/mca-fixture.mjs";
import { quiet as baseQuiet } from "../helpers/foreign-core.mjs";
import { treeHash } from "../../payload/core/lib/digest.mjs";

const quiet = [...baseQuiet, "--no-permissions"];

let world;

const CORE_BIN = ".agents/core/bin/agency.mjs";

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

async function plantIdenticalCore() {
  await world.mca(quiet);
  const core = join(world.ws, ".agents", "core");
  const enginePayload = join(world.engine, "current", "payload", "core");
  rmSync(core, { recursive: true });
  rmSync(join(world.ws, ".agents", "kit.lock.json"));
  cpSync(enginePayload, core, { recursive: true });
  const held = world.box.path("held-agency.mjs");
  linkSync(join(world.ws, CORE_BIN), held);
  return held;
}

for (const mode of [[], ["--copy"]]) {
  test(`MCA-74: an identical core folder without a record is rewritten, not adopted: ${mode[0] ?? "--link"}`, async () => {
    const held = await plantIdenticalCore();
    const result = await world.mca([...quiet, ...mode]);
    assert.equal(result.code, 0, result.err);
    assert.notEqual(statSync(join(world.ws, CORE_BIN)).ino, statSync(held).ino);
    const entry = world.entry(".agents/core");
    assert.equal(entry.mode, "copied");
    assert.equal(
      entry.sha256,
      treeHash(join(world.engine, "current", "payload", "core")),
    );
  });
}

test("MCA-74: a recorded copy is kept on the next init", async () => {
  await world.mca([...quiet, "--copy"]);
  const before = statSync(join(world.ws, CORE_BIN)).ino;
  const result = await world.mca([...quiet, "--copy"]);
  assert.equal(result.code, 0, result.err);
  assert.equal(statSync(join(world.ws, CORE_BIN)).ino, before);
});

const gitCases = [
  ".agents/.git",
  ".claude/.git",
  ".agents/core/.git",
  ".agents/skills/agency-setup/.git",
  ".claude/skills/agency-setup/.git",
  ".agents/agents/explorer/.git",
  ".agents/overlay/rules/.git",
  ".claude/agents/.git",
  ".claude/commands/.git",
  ".agents/core/lib/compiler/.git",
];

for (const rel of gitCases) {
  test(`MCA-74: init refuses a kit folder that is its own git repo: ${rel}`, async () => {
    mkdirSync(join(world.ws, rel), { recursive: true });
    const result = await world.mca(quiet);
    assert.equal(result.code, 1);
    assert.match(result.err, /KIT_DIR_IN_GIT/);
    assert.equal(world.exists(".agents/kit.lock.json"), false);
    assert.equal(world.exists(".mcp.json"), false);
  });
}

const AGENT_COPIES = [
  ".claude/agents/my-agent.md",
  ".agents/agents/my-agent/agent.md",
];

for (const rel of AGENT_COPIES) {
  test(`MCA-81: a user copy of a kit-made agent file survives uninstall: ${rel}`, async () => {
    await world.mca(quiet);
    const made = [
      ".claude/agents/code-reviewer.md",
      ".agents/agents/code-reviewer/agent.md",
    ].find((candidate) => world.exists(candidate));
    assert.ok(made, "a kit-made agent file exists");
    const text = readFileSync(join(world.ws, made), "utf8");
    mkdirSync(dirname(join(world.ws, rel)), { recursive: true });
    writeFileSync(join(world.ws, rel), text);
    const result = await world.mca(["init", "--yes", "--no-third-party"]);
    assert.equal(result.code, 0, result.err);
    assert.equal(world.entry(rel), undefined);
    const gone = await world.mca(["uninstall", "--yes"]);
    assert.equal(gone.code, 0, gone.err);
    assert.equal(world.read(rel), text);
  });
}

const OWN_SKILLS = [
  ".claude/skills/my-own/SKILL.md",
  ".agents/skills/my-own/SKILL.md",
  ".claude/skills/mca-thing/SKILL.md",
  ".agents/skills/mca-thing/SKILL.md",
];

for (const rel of OWN_SKILLS) {
  test(`a user skill folder is never linked, recorded or retired: ${rel}`, async () => {
    const text = `---\nname: own\n---\nmine ${rel}\n`;
    const folder = dirname(rel);
    mkdirSync(join(world.ws, folder), { recursive: true });
    writeFileSync(join(world.ws, rel), text);
    const first = await world.mca(quiet);
    assert.equal(first.code, 0, first.err);
    const inFolder = (path) => path === folder || path.startsWith(`${folder}/`);
    for (const argv of [
      ["init", "--yes", "--no-third-party"],
      ["update", "--yes"],
      ["upgrade"],
      ["upgrade", "--yes"],
    ]) {
      const step = await world.mca(argv, {
        fetcher: fakeFetcher({ files: catalogFiles() }),
      });
      assert.equal(step.code, 0, step.err);
      assert.equal(world.read(rel), text, argv.join(" "));
      assert.equal(
        lstatSync(join(world.ws, folder)).isSymbolicLink(),
        false,
        argv.join(" "),
      );
      assert.equal(
        world.lock().entries.some((entry) => inFolder(entry.path)),
        false,
        argv.join(" "),
      );
    }
    const gone = await world.mca(["uninstall", "--yes"]);
    assert.equal(gone.code, 0, gone.err);
    assert.equal(world.read(rel), text);
  });
}
