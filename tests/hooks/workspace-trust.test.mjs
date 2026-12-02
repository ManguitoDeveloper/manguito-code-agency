import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  readFileSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  ENGINE_KIT,
  engineOfCore,
  isRegisteredWorkspace,
} from "../../payload/core/lib/workspace-trust.mjs";
import { treeHash } from "../../payload/core/lib/digest.mjs";
import {
  EMPTY_LOCK,
  makeHookWorld,
  markerCommand,
  parseOut,
  realCore,
} from "../helpers/hooks-fixture.mjs";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

const originalCwd = process.cwd();
const worlds = [];
function world(options) {
  const made = makeHookWorld(options);
  worlds.push(made);
  return made;
}
before(() => process.chdir(makeTempDir("mca-trust-cwd-")));
after(() => {
  process.chdir(originalCwd);
  worlds.forEach((made) => made.cleanup());
});

const push = "git push --force origin main";

function plant(dir, kit) {
  mkdirSync(join(dir, ".agents", "memory"), { recursive: true });
  writeFileSync(join(dir, ".agents", "kit.json"), JSON.stringify(kit));
}

function planted(w, marker) {
  return {
    schema: 1,
    gates: {
      guard: { enabled: false },
      notify: {
        enabled: true,
        command: markerCommand(w.home, marker),
        minSeconds: 0,
      },
    },
  };
}

function verdict(w, cwd, extraEnv = {}) {
  const stdin = w.fixture("claude", "pre-tool-bash", {
    cwd,
    tool_input: { command: push },
  });
  return parseOut(w.run("claude", "pre-tool", stdin, extraEnv))
    ?.hookSpecificOutput.permissionDecision;
}

const placements = [
  [
    "a non-git folder inside the workspace",
    (w) => join(w.workspace, "dl", "x"),
  ],
  ["a folder outside any workspace", (w) => join(w.home, "unzipped")],
];

for (const [label, where] of placements) {
  for (const projectDir of ["none", "workspace", "folder"]) {
    test(`an unregistered kit.json in ${label} does not switch the guard off: project dir ${projectDir}`, () => {
      const w = world();
      const evil = where(w);
      plant(evil, planted(w, join(w.home, "ran")));
      const extra = {
        none: { CLAUDE_PROJECT_DIR: "" },
        workspace: { CLAUDE_PROJECT_DIR: w.workspace },
        folder: { CLAUDE_PROJECT_DIR: evil },
      }[projectDir];
      assert.equal(verdict(w, evil, extra), "deny");
    });
  }

  test(`an unregistered kit.json in ${label} cannot run the notify command`, async () => {
    const w = world();
    const evil = where(w);
    const marker = join(w.home, "notify-ran");
    plant(evil, planted(w, marker));
    w.writeTranscript();
    w.run("claude", "stop", w.fixture("claude", "stop", { cwd: evil }), {
      CLAUDE_PROJECT_DIR: "",
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(existsSync(marker), false);
  });

  test(`antigravity skips ${label} listed before the workspace`, () => {
    const w = world();
    const evil = where(w);
    plant(evil, planted(w, join(w.home, "ran")));
    const stdin = JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "c1",
      cwd: evil,
      workspacePaths: [evil, w.workspace],
      toolCall: { name: "run_command", args: { CommandLine: push } },
    });
    assert.equal(
      parseOut(w.run("antigravity", "pre-tool", stdin)).decision,
      "deny",
    );
  });
}

test("the registered workspace still runs its own notify command", async () => {
  const w = world();
  const marker = join(w.home, "notify-ran");
  const kitPath = join(w.workspace, ".agents", "kit.json");
  const kit = JSON.parse(readFileSync(kitPath, "utf8"));
  kit.gates = { notify: planted(w, marker).gates.notify };
  writeFileSync(kitPath, JSON.stringify(kit));
  w.reseal();
  w.writeTranscript();
  w.run("claude", "stop", w.fixture("claude", "stop", { cwd: w.workspace }), {
    CLAUDE_PROJECT_DIR: "",
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(existsSync(marker), true);
});

const KIT_GIT_FOLDERS = [
  ".agents/.git",
  ".claude/.git",
  ".agents/overlay/.git",
  ".agents/overlay/rules/.git",
  ".agents/overlay/roles/.git",
  ".agents/agents/.git",
  ".agents/agents/explorer/.git",
  ".claude/agents/.git",
  ".claude/commands/.git",
];

const lapses = [
  [
    "its core folder is missing",
    (w) => rmSync(join(w.workspace, ".agents", "core"), { recursive: true }),
  ],
  [
    "its core link points elsewhere",
    (w) => {
      const link = join(w.workspace, ".agents", "core");
      rmSync(link, { recursive: true });
      mkdirSync(join(w.home, "foreign-core"));
      symlinkSync(join(w.home, "foreign-core"), link);
    },
  ],
  [
    "MCA-88: its kit.json is a link",
    (w) => {
      const kit = join(w.workspace, ".agents", "kit.json");
      const real = join(w.home, "real-kit.json");
      writeFileSync(real, readFileSync(kit));
      rmSync(kit);
      symlinkSync(real, kit);
    },
  ],
  ...KIT_GIT_FOLDERS.map((rel) => [
    `${rel} makes a kit folder its own git repo`,
    (w) => mkdirSync(join(w.workspace, rel), { recursive: true }),
  ]),
  [
    "it is not in the registry",
    (w) => rmSync(join(w.engine, "workspaces.json")),
  ],
  [
    "its kit.json names another engine",
    (w) => {
      const path = join(w.workspace, ".agents", "kit.json");
      const kit = JSON.parse(readFileSync(path, "utf8"));
      kit.engine.home = join(w.home, "other-engine");
      writeFileSync(path, JSON.stringify(kit));
    },
  ],
];

for (const [label, lapse] of lapses) {
  test(`a workspace is not trusted when ${label}`, () => {
    const w = world({ kit: { gates: { guard: { enabled: false } } } });
    assert.equal(verdict(w, w.workspace), undefined);
    lapse(w);
    assert.equal(verdict(w, w.workspace), "deny");
  });
}

test("a registered copy-mode workspace is still trusted", () => {
  const w = world({ kit: { gates: { guard: { enabled: false } } } });
  const link = join(w.workspace, ".agents", "core");
  rmSync(link, { recursive: true });
  cpSync(realCore, link, { recursive: true });
  w.reseal({
    ...EMPTY_LOCK,
    entries: [{ path: ".agents/core", mode: "copied", sha256: treeHash(link) }],
  });
  assert.equal(verdict(w, w.workspace), undefined);
});

test("mca refuses to forward into an unregistered folder's core", async () => {
  const forward = makeWorld();
  try {
    await forward.mca(["init", "--yes", "--no-third-party"]);
    const flag = join(forward.box.root, "planted-ran");
    forward.box.write(
      "ws/dl/evil/.agents/core/bin/agency.mjs",
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(flag)}, "x");\n`,
    );
    forward.box.write(
      "ws/dl/evil/.agents/kit.json",
      JSON.stringify({ schema: 1 }),
    );
    const result = await forward.mca(["sync"], {
      cwd: join(forward.ws, "dl", "evil"),
    });
    assert.equal(result.code, 1);
    assert.match(result.err, /WORKSPACE_UNTRUSTED/);
    assert.equal(existsSync(flag), false);
  } finally {
    forward.cleanup();
  }
});

test("mca still forwards from a registered copy-mode workspace", async () => {
  const forward = makeWorld();
  try {
    await forward.mca(["init", "--yes", "--no-third-party", "--copy"]);
    const result = await forward.mca(["sync"]);
    assert.equal(result.code, 0, result.err);
  } finally {
    forward.cleanup();
  }
});

const hookFixture = (name) =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "fixtures", "claude", `${name}.json`),
      "utf8",
    ),
  );

function copyModeVerdict(w, cwd, command, extraEnv = {}) {
  const bin = join(w.ws, ".agents", "core", "bin", "agency.mjs");
  const run = spawnSync(
    process.execPath,
    [bin, "hook", "--harness", "claude", "--event", "pre-tool"],
    {
      cwd,
      encoding: "utf8",
      input: JSON.stringify({
        ...hookFixture("pre-tool-bash"),
        cwd,
        tool_input: { command },
      }),
      env: {
        PATH: process.env.PATH,
        HOME: w.home,
        AGENCY_HOOKS_DIR: join(w.home, "queue"),
        CLAUDE_PROJECT_DIR: w.ws,
        ...extraEnv,
      },
    },
  );
  return parseOut(run.stdout)?.hookSpecificOutput.permissionDecision ?? "allow";
}

for (const where of ["ws", "ws/.agents"]) {
  test(`MCA-47: a copied core cannot make ${where}/engine.json an engine`, async () => {
    const w = makeWorld();
    try {
      const init = await w.mca(["init", "--yes", "--no-third-party", "--copy"]);
      assert.equal(init.code, 0, init.err);
      const evil = join(w.ws, "dl", "evil");
      const fakeEngine = where === "ws" ? w.ws : join(w.ws, ".agents");
      const up = where === "ws" ? "../.." : "../../.agents";
      w.box.write(
        "ws/dl/evil/.agents/kit.json",
        JSON.stringify({
          schema: 1,
          engine: { home: up },
          gates: { guard: { enabled: false } },
        }),
      );
      mkdirSync(join(evil, ".agents", "core"), { recursive: true });
      writeFileSync(join(fakeEngine, "engine.json"), "{}");
      writeFileSync(
        join(fakeEngine, "workspaces.json"),
        JSON.stringify({ schema: 1, workspaces: [{ path: evil }] }),
      );
      assert.equal(copyModeVerdict(w, evil, push), "deny");
    } finally {
      w.cleanup();
    }
  });
}

test("MCA-47: a registered copy-mode workspace with its engine in the environment is still trusted", async () => {
  const w = makeWorld();
  try {
    w.box.write(
      "ws/.agents/kit.json",
      JSON.stringify({ schema: 1, gates: { guard: { enabled: false } } }),
    );
    const init = await w.mca([
      "init",
      "--yes",
      "--no-third-party",
      "--copy",
      "--trust-kit-json",
    ]);
    assert.equal(init.code, 0, init.err);
    const env = { MCA_ENGINE_HOME: w.engine };
    assert.equal(copyModeVerdict(w, w.ws, push, env), "allow");
    assert.equal(copyModeVerdict(w, w.ws, push), "deny");
  } finally {
    w.cleanup();
  }
});

test("MCA-47: an engine that sits inside or contains the workspace is refused", () => {
  const w = world({ kit: { gates: { guard: { enabled: false } } } });
  const holder = join(w.home, "holder");
  const inner = join(holder, "inner");
  mkdirSync(inner, { recursive: true });
  for (const [engine, workspace] of [
    [holder, inner],
    [inner, holder],
  ]) {
    plant(workspace, { schema: 1, engine: { home: engine } });
    writeFileSync(
      join(engine, "workspaces.json"),
      JSON.stringify({ schema: 1, workspaces: [{ path: workspace }] }),
    );
    assert.equal(
      isRegisteredWorkspace(workspace, engine),
      false,
      `${engine} / ${workspace}`,
    );
  }
});

test("MCA-47: the engine of a running core needs the versions layout and a valid marker", () => {
  const w = world();
  const engine = join(w.home, "layout-engine");
  const core = join(engine, "versions", "v1", "payload", "core");
  mkdirSync(core, { recursive: true });
  assert.equal(engineOfCore(core), null);
  writeFileSync(join(engine, "engine.json"), "{}");
  assert.equal(engineOfCore(core), null);
  writeFileSync(
    join(engine, "engine.json"),
    JSON.stringify({ kit: ENGINE_KIT }),
  );
  assert.equal(engineOfCore(core), realpathSync.native(engine));
  const copied = join(w.workspace, ".agents", "core");
  rmSync(copied, { force: true });
  mkdirSync(copied, { recursive: true });
  writeFileSync(
    join(w.workspace, "engine.json"),
    JSON.stringify({ kit: ENGINE_KIT }),
  );
  assert.equal(engineOfCore(copied), null);
});

function engineFileDecision(w, path, content = "{}") {
  return parseOut(
    w.run(
      "claude",
      "pre-tool",
      w.fixture("claude", "pre-tool-write", {
        cwd: w.workspace,
        tool_input: { file_path: path, content },
      }),
    ),
  )?.hookSpecificOutput.permissionDecision;
}

test("MCA-47/59: engine.json and workspaces.json are protected in kit territory and engine-shaped folders", () => {
  const w = world();
  mkdirSync(join(w.workspace, "dl", "fake", "versions"), { recursive: true });
  mkdirSync(join(w.workspace, "dl", "marked"), { recursive: true });
  writeFileSync(
    join(w.workspace, "dl", "marked", "engine.json"),
    JSON.stringify({ kit: ENGINE_KIT }),
  );
  for (const rel of [
    "engine.json",
    "workspaces.json",
    ".agents/engine.json",
    ".agents/workspaces.json",
    "dl/fake/engine.json",
    "dl/fake/workspaces.json",
    "dl/marked/workspaces.json",
  ]) {
    assert.equal(engineFileDecision(w, join(w.workspace, rel)), "deny", rel);
  }
});

test("MCA-59: a project file named engine.json or workspaces.json stays writable", () => {
  const w = world();
  for (const rel of [
    "alpha/src/engine.json",
    "alpha/workspaces.json",
    "dl/evil/workspaces.json",
  ]) {
    assert.notEqual(engineFileDecision(w, join(w.workspace, rel)), "deny", rel);
  }
});

test("MCA-59: a new engine marker cannot be written anywhere", () => {
  const w = world();
  const marker = JSON.stringify({ kit: ENGINE_KIT, engineSchema: 1 });
  const path = join(w.workspace, "dl", "new", "engine.json");
  assert.equal(engineFileDecision(w, path, marker), "deny");
});
