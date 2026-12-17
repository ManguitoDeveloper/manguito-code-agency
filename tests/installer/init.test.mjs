import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { onWindows } from "../helpers/platform.mjs";
import { listWorkspaces } from "../../src/installer/engine.mjs";
import { writePnpmRepo } from "../helpers/allow-rules.mjs";
import {
  makeWorld,
  packageVersion,
  snapshotTree,
} from "../helpers/mca-fixture.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const quiet = ["init", "--yes", "--no-third-party"];

test("init lays out the workspace and registers it", async () => {
  const { code, out } = await world.mca(quiet);
  assert.equal(code, 0, out);
  const kit = world.json(".agents/kit.json");
  assert.deepEqual(kit.workspace.repos, ["alpha", "beta"]);
  assert.equal(kit.engine.home, "../engine");
  const core = join(world.ws, ".agents", "core");
  if (!onWindows) {
    assert.equal(lstatSync(core).isSymbolicLink(), true);
    assert.match(
      readlinkSync(core),
      /^\.\.\/\.\.\/engine\/current\/payload\/core$/,
    );
    assert.equal(
      readlinkSync(join(world.ws, ".claude", "skills", "agency-plan")),
      "../../.agents/skills/agency-plan",
    );
  }
  assert.equal(existsSync(join(core, "bin", "agency.mjs")), true);
  assert.equal(world.exists("AGENTS.md"), true);
  assert.match(world.read("CLAUDE.md"), /@AGENTS\.md/);
  assert.equal(world.exists(".claude/agents/planner.md"), true);
  assert.equal(world.exists(".agents/agents/planner/agent.md"), true);
  assert.equal(world.exists(".agents/state/plans/reference"), true);
  assert.equal(world.exists(".agents/memory"), true);
  assert.equal(world.exists(".mcp.json"), false);
  assert.equal(world.exists(".agents/hooks.json"), true);
  assert.deepEqual(
    listWorkspaces({ engineHome: world.engine, homedir: world.home }),
    [world.ws],
  );
  const lock = world.lock();
  assert.equal(lock.schema, 1);
  assert.match(
    lock.engineVersion,
    new RegExp(`^${packageVersion}\\+[0-9a-f]{8}$`),
  );
  const modes = Object.fromEntries(lock.entries.map((e) => [e.path, e.mode]));
  assert.equal(modes[".agents/core"], onWindows ? "copied" : "linked");
  assert.equal(modes[".claude/agents/planner.md"], "created");
  assert.equal(modes["AGENTS.md"], "created");
  assert.equal(modes[".claude/settings.json"], "created");
});

test("second init changes nothing in the workspace or the engine", async () => {
  await world.mca(quiet);
  const before = [snapshotTree(world.ws), snapshotTree(world.engine)];
  const second = await world.mca(quiet);
  assert.equal(second.code, 0);
  assert.match(second.out, /No file changes\./);
  assert.doesNotMatch(second.out, /^\s+(update|merge|create)\s/m);
  assert.match(second.out, /^\s+unchanged\s+\.claude\/settings\.json/m);
  assert.match(second.out, /reused version/);
  assert.deepEqual(snapshotTree(world.ws), before[0]);
  assert.deepEqual(snapshotTree(world.engine), before[1]);
});

test("dry-run prints the plan and writes nothing anywhere", async () => {
  const before = [snapshotTree(world.ws), snapshotTree(world.engine)];
  const { code, out } = await world.mca([
    "init",
    "--dry-run",
    "--no-third-party",
  ]);
  assert.equal(code, 0);
  assert.match(out, /Plan:/);
  assert.match(out, /Dry run: nothing was written\./);
  assert.match(out, /install version/);
  assert.deepEqual(snapshotTree(world.ws), before[0]);
  assert.deepEqual(snapshotTree(world.engine), before[1]);
  assert.equal(existsSync(join(world.ws, ".agents")), false);
});

test("an existing kit.json is never overwritten, only engine.home is filled", async () => {
  world.box.write(
    "ws/.agents/kit.json",
    `${JSON.stringify({ schema: 1, budget: { alwaysOnBytes: 15000 }, custom: true }, null, 2)}\n`,
  );
  await world.mca(quiet);
  const kit = world.json(".agents/kit.json");
  assert.equal(kit.budget.alwaysOnBytes, 15000);
  assert.equal(kit.custom, true);
  assert.equal(kit.engine.home, "../engine");
  assert.equal(kit.workspace, undefined);
});

test("--harness seeds only the chosen harness and skips the other targets", async () => {
  await world.mca([...quiet, "--harness", "antigravity"]);
  const kit = world.json(".agents/kit.json");
  assert.equal(kit.harnesses.claude.enabled, false);
  assert.equal(world.exists(".claude/agents"), false);
  assert.equal(world.exists(".agents/agents/planner/agent.md"), true);
  assert.equal(world.exists("CLAUDE.md"), false);
});

test("--copy writes real folders recorded as copied", async () => {
  await world.mca([...quiet, "--copy"]);
  const core = join(world.ws, ".agents", "core");
  assert.equal(lstatSync(core).isSymbolicLink(), false);
  assert.equal(existsSync(join(core, "bin", "agency.mjs")), true);
  assert.equal(world.entry(".agents/core").mode, "copied");
  assert.match(world.entry(".agents/core").sha256, /^[0-9a-f]{64}$/);
  const again = await world.mca([...quiet, "--copy"]);
  assert.match(again.out, /No file changes\./);
});

const refusals = [
  ["zero child repos with --yes", [], ["--yes"], true, "WORKSPACE_FEW_REPOS"],
  [
    "one child repo with --yes",
    ["only"],
    ["--yes"],
    true,
    "WORKSPACE_FEW_REPOS",
  ],
  ["one child repo, user declines", ["only"], [], false, "WORKSPACE_FEW_REPOS"],
];

for (const [label, repos, flags, confirms, code] of refusals) {
  test(`refuses: ${label}`, async () => {
    const small = makeWorld({ repos });
    try {
      const result = await small.mca(["init", "--no-third-party", ...flags], {
        confirm: async () => false,
      });
      assert.equal(
        result.code,
        1,
        confirms ? "yes alone must not pass" : "declined",
      );
      assert.match(result.err, new RegExp(code));
      assert.equal(small.exists(".agents"), false);
    } finally {
      small.cleanup();
    }
  });
}

const accepted = [
  [
    "one child repo with --yes --allow-few-repos",
    ["only"],
    ["--yes", "--allow-few-repos"],
    false,
  ],
  ["one child repo, user confirms", ["only"], [], true],
];

for (const [label, repos, flags, interactive] of accepted) {
  test(`accepts: ${label}`, async () => {
    const small = makeWorld({ repos });
    try {
      const result = await small.mca(["init", "--no-third-party", ...flags], {
        confirm: async () => interactive || flags.includes("--yes"),
      });
      assert.equal(result.code, 0, result.err);
      assert.equal(small.exists(".agents/kit.json"), true);
    } finally {
      small.cleanup();
    }
  });
}

test("refuses inside a repo and never writes there", async () => {
  const inside = join(world.ws, "alpha", "packages", "x");
  world.box.mkdir("ws", "alpha", "packages", "x");
  const declined = await world.mca(
    quiet.slice(0, 1).concat(["--no-third-party"]),
    {
      cwd: inside,
      confirm: async () => false,
    },
  );
  assert.equal(declined.code, 1);
  assert.match(declined.err, /WORKSPACE_IN_REPO/);
  const withYes = await world.mca(quiet, { cwd: inside });
  assert.equal(withYes.code, 1);
  assert.match(withYes.err, /WORKSPACE_IN_REPO/);
  assert.equal(existsSync(join(inside, ".agents")), false);
  assert.equal(existsSync(join(world.ws, "alpha", ".agents")), false);
  assert.equal(world.exists(".agents"), false);
});

test("inside a repo, an interactive yes installs in the parent workspace", async () => {
  const result = await world.mca(["init", "--no-third-party"], {
    cwd: join(world.ws, "alpha"),
    confirm: async () => true,
  });
  assert.equal(result.code, 0, result.err);
  assert.equal(world.exists(".agents/kit.json"), true);
  assert.equal(existsSync(join(world.ws, "alpha", ".agents")), false);
});

test("child repo files are never written", async () => {
  world.box.write("ws/beta/.claude/own.md", "mine");
  world.box.write("ws/beta/AGENTS.md", "repo rules");
  const before = snapshotTree(join(world.ws, "beta"));
  await world.mca(quiet);
  assert.deepEqual(snapshotTree(join(world.ws, "beta")), before);
});

test("an unusable engine path is reported with its code", async () => {
  const result = await world.mca(quiet, {
    env: { MCA_ENGINE_HOME: world.ws },
  });
  assert.equal(result.code, 1);
  assert.match(result.err, /ENGINE_OVERLAPS_WORKSPACE/);
});

const parityPaths = [
  "CLAUDE.md",
  ".claude/agents/",
  ".claude/settings.json",
  ".agents/agents/",
  ".agents/hooks.json",
  ".mcp.json",
];

const parityCases = [
  ["claude", [".claude/agents/", "CLAUDE.md"], [".agents/agents/"]],
  [
    "antigravity",
    [".agents/agents/", ".agents/hooks.json"],
    [".claude/agents/", "CLAUDE.md"],
  ],
  ["claude,antigravity", [".claude/agents/", ".agents/agents/"], []],
];

function plannedPaths(out) {
  return out
    .split("\n")
    .map((line) => /^\s+(?:create|merge|link|copy|update)\s+(\S+)/.exec(line))
    .filter(Boolean)
    .map((match) => match[1]);
}

for (const [harness, planned, unplanned] of parityCases) {
  test(`dry-run and apply agree on the files for --harness ${harness}`, async () => {
    const args = ["--no-third-party", "--harness", harness];
    const dry = await world.mca(["init", "--dry-run", ...args]);
    const listed = plannedPaths(dry.out);
    const mentioned = (path) =>
      listed.some((item) => item === path || path.startsWith(item));
    await world.mca(["init", "--yes", ...args]);
    for (const path of parityPaths) {
      assert.equal(
        mentioned(path),
        world.exists(path.replace(/\/$/, "")),
        path,
      );
    }
    for (const path of planned) assert.equal(mentioned(path), true, path);
    for (const path of unplanned) assert.equal(mentioned(path), false, path);
  });
}

test("the plan lists the permission rules by group and each repo with its left-out scripts", async () => {
  writePnpmRepo(
    world,
    "alpha",
    { lint: "eslint .", validate: "pnpm lint && pnpm deploy" },
    { remote: "https://github.com/acme/alpha.git" },
  );
  const result = await world.mca([...quiet, "--dry-run"]);
  assert.equal(result.code, 0, result.err);
  assert.match(
    result.out,
    /^Permissions: on \(\d+ rules the agent runs without asking\)$/m,
  );
  assert.match(
    result.out,
    /^ {2}kit: node \.agents\/core\/bin\/agency\.mjs doctor, /m,
  );
  assert.match(result.out, /^ {2}github-read: gh pr view \*, /m);
  assert.match(
    result.out,
    /^ {2}alpha: pnpm, allowed lint; GitHub remote; left out validate \(contains "deploy"\)$/m,
  );
  assert.match(result.out, /create\s+\.claude\/settings\.json/);
  assert.equal(world.exists(".agents"), false);
});
