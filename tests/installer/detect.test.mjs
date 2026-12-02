import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, symlinkSync } from "node:fs";
import {
  detectHarnesses,
  detectWorkspace,
  evaluateWorkspace,
  findChildRepos,
  findGitRoot,
  findOnPath,
  nearestNonRepoParent,
  parseHarnessOverride,
} from "../../src/installer/detect.mjs";
import { makeSandbox } from "../helpers/installer-fixture.mjs";
import { posixOnly } from "../helpers/platform.mjs";

let box;

beforeEach(() => {
  box = makeSandbox();
});

afterEach(() => box.cleanup());

function binDir(...names) {
  for (const name of names) {
    box.write(`bin/${name}`, "#!/bin/sh\n");
    chmodSync(box.path("bin", name), 0o755);
  }
  return box.path("bin");
}

const workspaceCases = [
  ["two child repos", ["a", "b"], "ok", false],
  ["three child repos", ["a", "b", "c"], "ok", false],
  ["one child repo", ["a"], "few-repos", true],
  ["no child repos", [], "few-repos", true],
];

for (const [label, repos, status, warns] of workspaceCases) {
  test(`detectWorkspace: ${label}`, () => {
    box.mkdir("ws");
    for (const name of repos) box.repo("ws", name);
    box.mkdir("ws", "plain");
    const result = detectWorkspace(box.path("ws"), { pathEnv: "" });
    assert.equal(result.status, status);
    assert.deepEqual(result.repos, repos);
    assert.equal(result.warnings.length > 0, warns);
  });
}

test("child repo discovery ignores nested repos, files and node_modules", () => {
  box.repo("ws", "a");
  box.repo("ws", "deep", "inner");
  box.repo("ws", "node_modules", "pkg");
  box.write("ws/notes.txt", "x");
  box.write("ws/worktree/.git", "gitdir: ../a/.git/worktrees/w");
  assert.deepEqual(findChildRepos(box.path("ws")), ["a", "worktree"]);
});

test("inside a repo: warning, parent offer, never proceeds", () => {
  box.repo("ws", "a");
  box.repo("ws", "b");
  box.mkdir("ws", "a", "packages", "x");
  const result = detectWorkspace(box.path("ws", "a", "packages", "x"), {
    pathEnv: "",
  });
  assert.equal(result.status, "in-repo");
  assert.equal(result.gitRoot, box.path("ws", "a"));
  assert.equal(result.offerParent, box.path("ws"));
  assert.match(result.warnings[0], /never installs into a repo/);
  const decision = evaluateWorkspace(result, {
    yes: true,
    allowFewRepos: true,
    confirmed: true,
  });
  assert.deepEqual(decision, {
    proceed: false,
    reason: "in-repo",
    offerParent: box.path("ws"),
  });
});

test("the offered parent skips nested repos up the tree", () => {
  box.repo("outer");
  box.repo("outer", "inner");
  assert.equal(nearestNonRepoParent(box.path("outer", "inner")), box.root);
  assert.equal(nearestNonRepoParent(box.path("plain")), box.path("plain"));
});

test("findGitRoot walks up and returns null outside a work tree", () => {
  box.repo("r");
  box.mkdir("r", "a", "b");
  box.mkdir("free");
  assert.equal(findGitRoot(box.path("r", "a", "b")), box.path("r"));
  assert.equal(findGitRoot(box.path("free")), null);
});

test(
  "detectWorkspace resolves symlinked folders to their real path",
  posixOnly("symlinks need a privilege on Windows"),
  () => {
    box.repo("real", "a");
    box.repo("real", "b");
    symlinkSync(box.path("real"), box.path("link"));
    assert.equal(
      detectWorkspace(box.path("link"), { pathEnv: "" }).dir,
      box.path("real"),
    );
  },
);

const decisionCases = [
  ["ok proceeds", "ok", {}, true, "ok"],
  ["few repos blocks by default", "few-repos", {}, false, "needs-confirm"],
  [
    "few repos blocks with --yes alone",
    "few-repos",
    { yes: true },
    false,
    "needs-confirm",
  ],
  [
    "few repos blocks with --allow-few-repos alone",
    "few-repos",
    { allowFewRepos: true },
    false,
    "needs-confirm",
  ],
  [
    "few repos passes with --yes --allow-few-repos",
    "few-repos",
    { yes: true, allowFewRepos: true },
    true,
    "allow-few-repos",
  ],
  [
    "few repos passes with an interactive confirm",
    "few-repos",
    { confirmed: true },
    true,
    "confirmed",
  ],
];

for (const [label, status, flags, proceed, reason] of decisionCases) {
  test(`evaluateWorkspace: ${label}`, () => {
    const decision = evaluateWorkspace({ status, offerParent: null }, flags);
    assert.equal(decision.proceed, proceed);
    assert.equal(decision.reason, reason);
  });
}

const harnessCases = [
  ["nothing", [], [], { claude: [], antigravity: [] }],
  [
    "claude folder",
    [".claude/x"],
    [],
    { claude: [".claude/"], antigravity: [] },
  ],
  ["CLAUDE.md", ["CLAUDE.md"], [], { claude: ["CLAUDE.md"], antigravity: [] }],
  [
    "agents folder",
    [".agents/x"],
    [],
    { claude: [], antigravity: [".agents/"] },
  ],
  [
    "AGENTS.md and GEMINI.md",
    ["AGENTS.md", "GEMINI.md"],
    [],
    { claude: [], antigravity: ["AGENTS.md", "GEMINI.md"] },
  ],
  [
    "claude binary",
    [],
    ["claude"],
    { claude: ["claude on PATH"], antigravity: [] },
  ],
  ["agy binary", [], ["agy"], { claude: [], antigravity: ["agy on PATH"] }],
  [
    "both",
    [".claude/x", ".agents/x"],
    ["claude", "agy"],
    {
      claude: [".claude/", "claude on PATH"],
      antigravity: [".agents/", "agy on PATH"],
    },
  ],
];

for (const [label, files, bins, expected] of harnessCases) {
  test(`detectHarnesses: ${label}`, () => {
    box.mkdir("ws");
    for (const file of files) box.write(`ws/${file}`);
    const pathEnv = binDir(...bins);
    const result = detectHarnesses(box.path("ws"), {
      pathEnv,
      platform: process.platform,
    });
    assert.deepEqual(result.harnesses.claude.signals, expected.claude);
    assert.deepEqual(
      result.harnesses.antigravity.signals,
      expected.antigravity,
    );
    assert.equal(result.harnesses.claude.detected, expected.claude.length > 0);
    assert.equal(
      result.harnesses.antigravity.detected,
      expected.antigravity.length > 0,
    );
  });
}

const winPathRows = [
  ["claude", "claude.CMD", ".EXE;.CMD", "claude on PATH"],
  ["claude", "claude.EXE", ".EXE;.CMD;.BAT", "claude on PATH"],
  ["antigravity", "agy.CMD", ".COM;.EXE;.CMD", "agy on PATH"],
];

for (const [harness, file, pathExt, signal] of winPathRows) {
  test(`detectHarnesses on win32 finds ${file} through PATHEXT ${pathExt}`, () => {
    box.mkdir("ws");
    box.write(`bin/${file}`);
    chmodSync(box.path("bin", file), 0o755);
    const result = detectHarnesses(box.path("ws"), {
      pathEnv: box.path("bin"),
      platform: "win32",
      pathExt,
    });
    assert.deepEqual(result.harnesses[harness].signals, [signal]);
  });
}

test("other harness folders are reported as unsupported", () => {
  box.mkdir("ws", ".cursor");
  box.mkdir("ws", ".codex");
  const result = detectHarnesses(box.path("ws"), { pathEnv: "" });
  assert.deepEqual(result.unsupported, [".codex", ".cursor"]);
});

test(
  "findOnPath ignores non-executable files and missing names",
  posixOnly("the execute bit"),
  () => {
    box.write("bin/claude", "x");
    chmodSync(box.path("bin", "claude"), 0o644);
    assert.equal(findOnPath("claude", { pathEnv: box.path("bin") }), null);
    assert.equal(findOnPath("agy", { pathEnv: box.path("bin") }), null);
    chmodSync(box.path("bin", "claude"), 0o755);
    assert.equal(
      findOnPath("claude", { pathEnv: box.path("bin") }),
      box.path("bin", "claude"),
    );
  },
);

const overrideCases = [
  ["claude", ["claude"]],
  ["claude,antigravity", ["claude", "antigravity"]],
  [" antigravity , claude ,claude", ["antigravity", "claude"]],
];

for (const [input, expected] of overrideCases) {
  test(`parseHarnessOverride accepts "${input}"`, () => {
    assert.deepEqual(parseHarnessOverride(input), expected);
  });
}

for (const input of ["", ",", "cursor", "claude,codex"]) {
  test(`parseHarnessOverride rejects "${input}"`, () => {
    assert.throws(() => parseHarnessOverride(input));
  });
}
