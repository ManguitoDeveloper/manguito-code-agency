import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { kitSafetyProblems } from "../../src/installer/kit-safety.mjs";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { quiet } from "../helpers/foreign-core.mjs";
import { slashPath } from "../helpers/platform.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const config = (value) => `[core]\n\tbare = false\n\tworktree = ${value}\n`;

const worktreeCases = [
  [
    "relative to a vendored repo",
    () => [["vendor/x/.git/config", config("../../../.agents")]],
  ],
  ["quoted", () => [["vendor/x/.git/config", config('"../../../.claude"')]]],
  [
    "absolute",
    () => [["vendor/x/.git/config", config(`${slashPath(world.ws)}/.agents`)]],
  ],
  [
    "a parent that holds the kit folders",
    () => [["vendor/x/.git/config", config("../../..")]],
  ],
  ["a child repo", () => [["alpha/.git/config", config("../../.agents")]]],
  [
    "a git file pointing at a separate git dir",
    () => [
      ["vendor/y/.git", "gitdir: ../../gitdirs/y\n"],
      ["gitdirs/y/config", config("../../.agents")],
    ],
  ],
  [
    "a linked worktree whose common dir sets it",
    () => [
      ["vendor/z/.git", "gitdir: ../../gitdirs/z\n"],
      ["gitdirs/z/commondir", "../common\n"],
      ["gitdirs/common/config", config("../../.agents")],
    ],
  ],
  [
    "a deep repo",
    () => [["vendor/a/b/c/.git/config", config("../../../../../.agents")]],
  ],
  [
    "a repo six folders down",
    () => [["a/b/c/d/e/f/.git/config", config("../../../../../../../.agents")]],
  ],
  [
    "the key on the section line",
    () => [
      [
        "vendor/x/.git/config",
        "[core] worktree = ../../../.agents\n\tbare = false\n",
      ],
    ],
  ],
  [
    "a trailing comment",
    () => [["vendor/x/.git/config", config("../../../.agents ; note")]],
  ],
  [
    "a backslash continuation",
    () => [["vendor/x/.git/config", config("../../../\\\n.agents")]],
  ],
  [
    "a setting that comes from an included file",
    () => [
      ["vendor/x/.git/config", "[include]\n\tpath = more\n"],
      ["vendor/x/.git/more", config("../../../.agents")],
    ],
  ],
  [
    "a bare layout with no .git entry",
    () => [
      ["vendor/v.git/HEAD", "ref: refs/heads/main\n"],
      ["vendor/v.git/objects/.keep", ""],
      ["vendor/v.git/config", config("../../.agents")],
    ],
  ],
  [
    "a repo inside another repo",
    () => [
      ["vendor/outer/.git/config", "[core]\n\tbare = false\n"],
      [
        "vendor/outer/tools/inner/.git/config",
        config("../../../../../.agents"),
      ],
    ],
  ],
];

function plant(files) {
  for (const [rel, text] of files) {
    mkdirSync(dirname(world.box.path("ws", rel)), { recursive: true });
    writeFileSync(world.box.path("ws", rel), text);
  }
}

for (const [label, files] of worktreeCases) {
  test(`MCA-89: init refuses a repo whose core.worktree reaches the kit folders: ${label}`, async () => {
    plant(files());
    const result = await world.mca(quiet);
    assert.equal(result.code, 1);
    assert.match(result.err, /\[KIT_DIR_IN_GIT\]/);
    assert.match(result.err, /sets core\.worktree into \.(agents|claude)/);
    assert.equal(world.exists(".agents/kit.lock.json"), false);
  });

  test(`MCA-89: doctor fails on a repo whose core.worktree reaches the kit folders: ${label}`, async () => {
    await world.mca(quiet);
    plant(files());
    const result = await world.mca(["doctor"]);
    assert.equal(result.code, 1);
    assert.match(result.out, /FAIL kit-git: .*core\.worktree/);
  });
}

test("MCA-89: a repo whose core.worktree points elsewhere does not block init", async () => {
  plant([["vendor/x/.git/config", config("../../../alpha")]]);
  const result = await world.mca(quiet);
  assert.equal(result.code, 0, result.err);
});

const nestedGit = [
  ".agents/agents/explorer/.git",
  ".claude/commands/.git",
  ".agents/overlay/rules/.git",
];

for (const rel of nestedGit) {
  test(`MCA-89: doctor fails on a git folder inside the kit folders: ${rel}`, async () => {
    await world.mca(quiet);
    mkdirSync(world.box.path("ws", rel), { recursive: true });
    const result = await world.mca(["doctor"]);
    assert.equal(result.code, 1);
    assert.match(result.out, /FAIL kit-git: .* is its own git repository/);
  });
}

test("MCA-89: a git folder inside .agents/state or .agents/memory is not a kit folder", async () => {
  mkdirSync(world.box.path("ws", ".agents/state/references/x/.git"), {
    recursive: true,
  });
  mkdirSync(world.box.path("ws", ".agents/memory/y/.git"), {
    recursive: true,
  });
  const result = await world.mca(quiet);
  assert.equal(result.code, 0, result.err);
});

test("MCA-89: a scan that stops early says so in doctor as a warning, not a failure", async () => {
  await world.mca(quiet);
  for (let i = 0; i < 20_001; i += 1) {
    mkdirSync(world.box.path("ws", "pad", `d${i}`), { recursive: true });
  }
  const result = await world.mca(["doctor"]);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /WARN +kit-git: .*stopped/);
});

test("MCA-89: without git on the path a config that includes another file still refuses", () => {
  plant([["vendor/x/.git/config", "[include]\n\tpath = more\n"]]);
  const path = process.env.PATH;
  process.env.PATH = "";
  try {
    const codes = kitSafetyProblems(world.ws).map((problem) => problem.code);
    assert.deepEqual(codes, ["KIT_DIR_IN_GIT"]);
  } finally {
    process.env.PATH = path;
  }
});

test("MCA-89: a worktree key that is not core.worktree is ignored", async () => {
  plant([
    [
      "vendor/x/.git/config",
      "[extensions]\n\tworktreeConfig = true\n[core]\n\tbare = false\n",
    ],
  ]);
  const result = await world.mca(quiet);
  assert.equal(result.code, 0, result.err);
});

test("MCA-101: 20,000 files under .claude/plans do not block install or doctor", async () => {
  const plans = world.box.path("ws", ".claude", "plans");
  mkdirSync(plans, { recursive: true });
  for (let i = 0; i < 20_000; i += 1) {
    writeFileSync(`${plans}/p${i}.md`, "");
  }
  const result = await world.mca(quiet);
  assert.equal(result.code, 0, result.err);
  const doctor = await world.mca(["doctor"]);
  assert.doesNotMatch(doctor.out, /KIT_DIR_SCAN_LIMIT/);
});

test("MCA-101: a git folder one level into another .claude folder is still found", async () => {
  await world.mca(quiet);
  mkdirSync(world.box.path("ws", ".claude", "plans", ".git"), {
    recursive: true,
  });
  const result = await world.mca(["doctor"]);
  assert.equal(result.code, 1);
  assert.match(result.out, /FAIL kit-git: .*plans.* is its own git repository/);
});
