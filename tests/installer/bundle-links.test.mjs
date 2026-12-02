import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { plantCore, quiet } from "../helpers/foreign-core.mjs";
import {
  enginesClean,
  plantLinks,
  runMcaProcess,
  versionsUntouched,
} from "../helpers/planted-links.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
  world.box.write("ws/AGENTS.md", "user notes\n");
});

afterEach(() => world.cleanup());

const LINK_ERROR = /\[LINK_IN_PATH\]/;
const FOREIGN_CORE = /\[CORE_FOREIGN\]/;
const KEPT_LINK = /exists and is not a kit link; left alone/;

const installCases = [
  [
    "MCA-77: .agents/.removed into the engine",
    [[".agents/.removed", "@engine/versions"]],
    ["--force"],
    true,
    LINK_ERROR,
  ],
  [
    "MCA-77: .agents/.backup into the engine",
    [[".agents/.backup", "@engine/versions"]],
    [],
    false,
    LINK_ERROR,
  ],
  [
    "MCA-78: a loop link inside the core",
    [[".agents/core/loop", ".."]],
    [],
    true,
    FOREIGN_CORE,
  ],
  [
    "MCA-78: two loop links inside the core, copy mode",
    [
      [".agents/core/a", "."],
      [".agents/core/b", "."],
    ],
    ["--copy"],
    true,
    FOREIGN_CORE,
  ],
  [
    "MCA-78: a loop link in a skill folder",
    [[".claude/skills/agency-setup", "."]],
    [],
    false,
    null,
  ],
];

for (const [label, links, extra, foreignCore, ending] of installCases) {
  test(`${label}: init ends, the engine stays clean`, () => {
    if (foreignCore) plantCore(world, "folder");
    plantLinks(world, links);
    const result = runMcaProcess(world, [...quiet, ...extra]);
    assert.equal(result.timedOut, false);
    assert.equal(result.code, 1);
    if (ending === null) {
      assert.equal(result.err, "");
      assert.match(result.out, KEPT_LINK);
    } else {
      assert.match(result.err, ending);
    }
    assert.equal(enginesClean(world), true);
    assert.equal(versionsUntouched(world), true);
  });
}

test("MCA-77: the refusal names the link and the fix", () => {
  plantLinks(world, [[".agents/.backup", "@engine/versions"]]);
  const result = runMcaProcess(world, quiet);
  assert.equal(result.code, 1);
  assert.match(result.err, /LINK_IN_PATH/);
  assert.match(result.err, /\.agents\/\.backup/);
  assert.match(result.err, /real folder/);
});

const uninstallCases = [
  [
    "MCA-79: .agents/skills linked into the engine skills",
    [[".agents/skills", `@engine/current/payload/skills`]],
  ],
  [
    "MCA-79: .agents/skills linked into the engine payload",
    [[".agents/skills", `@engine/current/payload`]],
  ],
];

for (const [label, links] of uninstallCases) {
  test(`${label}: uninstall completes and keeps the entries`, async () => {
    const installed = await world.mca(quiet);
    assert.equal(installed.code, 0, installed.err);
    plantLinks(world, links);
    const result = runMcaProcess(world, ["uninstall", "--yes"]);
    assert.equal(result.timedOut, false);
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /Skipped \.agents\/skills\/agency-/);
    assert.equal(enginesClean(world), true);
    assert.equal(world.exists(join(".agents", "kit.lock.json")), true);
  });
}

const SECRET = "SECRET-MARKER\n";

const kitLinkCases = [
  ["MCA-88: kit.json", ".agents/kit.json", "ws/vendor/kit/kit.json", "file"],
  [
    "MCA-88: kit.lock.json",
    ".agents/kit.lock.json",
    "ws/notes/lock.json",
    "file",
  ],
  ["MCA-88: hooks.json", ".agents/hooks.json", "ws/notes/hooks.json", "file"],
  ["MCA-88: .mcp.json", ".mcp.json", "ws/notes/mcp.json", "file"],
  [
    "MCA-88: settings.json",
    ".claude/settings.json",
    "ws/notes/settings.json",
    "file",
  ],
  [
    "MCA-88: settings.local.json",
    ".claude/settings.local.json",
    "ws/notes/local.json",
    "file",
  ],
  [
    "MCA-88: kit.json into a nested git folder",
    ".agents/kit.json",
    "ws/vendor/inner/kit.json",
    "file",
    "ws/vendor/inner/.git",
  ],
  [
    "MCA-88: .mcp.json into a git folder inside a child repo",
    ".mcp.json",
    "ws/alpha/deep/inner/mcp.json",
    "file",
    "ws/alpha/deep/inner/.git",
  ],
  [
    "MCA-83: overlay rule into a file outside the workspace",
    ".agents/overlay/rules/x.md",
    "outside/id_rsa",
    "file",
  ],
  [
    "MCA-83: overlay role into a file outside the workspace",
    ".agents/overlay/roles/x.md",
    "outside/role.md",
    "file",
  ],
  ["MCA-94: .agents/memory", ".agents/memory", "outside/mem", "folder"],
  ["MCA-94: .agents/state", ".agents/state", "outside/state", "folder"],
];

function plantKitLink([, link, target, kind, gitFolder]) {
  const seed = kind === "folder" ? `${target}/note.md` : target;
  world.box.write(seed, SECRET);
  if (gitFolder) world.box.mkdir(...gitFolder.split("/"));
  plantLinks(world, [[link, world.box.path(target)]]);
  return () =>
    kind === "folder"
      ? readdirSync(world.box.path(target)).join(",")
      : readFileSync(world.box.path(target), "utf8");
}

for (const row of kitLinkCases) {
  const [label, link, , kind] = row;
  test(`${label}: init stops at the link and writes nothing`, () => {
    const snapshot = plantKitLink(row);
    const before = snapshot();
    const result = runMcaProcess(world, quiet);
    assert.equal(result.code, 1);
    assert.match(result.err, /\[LINK_IN_PATH\]/);
    assert.ok(result.err.includes(`mca: ${link} is a symbolic link`));
    assert.match(result.err, new RegExp(`real ${kind}`));
    assert.equal(snapshot(), before);
    assert.equal(world.exists(".agents/core"), false);
  });

  test(`${label}: doctor fails on the link`, async () => {
    await world.mca(quiet);
    plantKitLink(row);
    const result = runMcaProcess(world, ["doctor", "--workspace", world.ws]);
    assert.equal(result.code, 1);
    assert.match(result.out, /FAIL kit-links/);
    assert.ok(result.out.includes(`${link} is a symbolic link`));
    assert.match(result.out, /\[LINK_IN_PATH\]/);
  });
}

test("MCA-88: a bare doctor finds a folder whose kit.json is a link and reports it", async () => {
  await world.mca(quiet);
  plantKitLink(kitLinkCases.find(([, link]) => link === ".agents/kit.json"));
  const result = runMcaProcess(world, ["doctor"]);
  assert.equal(result.code, 1);
  assert.doesNotMatch(result.err, /NOT_A_WORKSPACE/);
  assert.match(result.out, /FAIL kit-links/);
  assert.ok(result.out.includes(".agents/kit.json is a symbolic link"));
});

for (const row of kitLinkCases.filter(([, link]) => link.includes("overlay"))) {
  test(`${row[0]}: sync refuses it and compiles nothing from the target`, async () => {
    await world.mca(quiet);
    plantKitLink(row);
    const result = runMcaProcess(world, ["sync"]);
    assert.equal(result.code, 1);
    assert.ok(result.err.includes(`${row[1]} is a symbolic link`));
    assert.equal(world.read("AGENTS.md").includes("SECRET-MARKER"), false);
  });
}
