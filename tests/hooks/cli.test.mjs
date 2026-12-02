import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  agencyBin,
  makeHookWorld,
  parseOut,
} from "../helpers/hooks-fixture.mjs";

const worlds = [];
function world(options) {
  const made = makeHookWorld(options);
  worlds.push(made);
  return made;
}
after(() => worlds.forEach((made) => made.cleanup()));

function linkedCore(w) {
  return join(w.workspace, ".agents", "core", "bin", "agency.mjs");
}

function bash(w, command, extra = {}) {
  return w.fixture("claude", "pre-tool-bash", {
    tool_input: { command },
    ...extra,
  });
}

test("latency: a clean pre-tool hook finishes well under 5 seconds", (t) => {
  const w = world();
  const samples = [];
  for (let i = 0; i < 5; i += 1) {
    const result = w.spawn("claude", "pre-tool", bash(w, "git status"));
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
    samples.push(result.ms);
  }
  samples.sort((a, b) => a - b);
  t.diagnostic(
    `clean pre-tool hook: median ${samples[2].toFixed(0)} ms, max ${samples[4].toFixed(0)} ms`,
  );
  assert.ok(samples[4] < 2500, `slowest ${samples[4]} ms`);
});

test("a deny exits 0 and prints the harness JSON", () => {
  const w = world();
  const result = w.spawn(
    "claude",
    "pre-tool",
    bash(w, "git push --force origin main"),
  );
  assert.equal(result.status, 0);
  assert.equal(
    parseOut(result.stdout).hookSpecificOutput.permissionDecision,
    "deny",
  );
});

test("the workspace is resolved from the event cwd through a symlinked core", () => {
  const w = world();
  const bin = linkedCore(w);
  const deep = join(w.workspace, "alpha", "src");
  const payload = bash(w, "git push --force origin main", { cwd: deep });
  const result = w.spawn("claude", "pre-tool", payload, { bin, cwd: deep });
  assert.equal(
    parseOut(result.stdout).hookSpecificOutput.permissionDecision,
    "deny",
  );
});

test("the workspace comes from the event, never from the script location", () => {
  const first = world();
  const bin = linkedCore(first);
  const second = world({ kit: { gates: { guard: { enabled: false } } } });
  const forceMain = (w) =>
    bash(w, "git push --force origin main", {
      cwd: join(w.workspace, "alpha"),
    });
  const denied = first.spawn("claude", "pre-tool", forceMain(first), {
    bin,
    cwd: second.workspace,
  });
  assert.equal(
    parseOut(denied.stdout).hookSpecificOutput.permissionDecision,
    "deny",
  );
  const allowed = second.spawn("claude", "pre-tool", forceMain(second), {
    bin,
    cwd: first.workspace,
  });
  assert.equal(allowed.stdout, "");
});

test("CLAUDE_PROJECT_DIR is used when the payload has no cwd", () => {
  const w = world();
  const payload = JSON.parse(bash(w, "git init"));
  delete payload.cwd;
  const result = w.spawn("claude", "pre-tool", JSON.stringify(payload), {
    cwd: w.home,
    extraEnv: { CLAUDE_PROJECT_DIR: w.workspace },
  });
  assert.equal(
    parseOut(result.stdout).hookSpecificOutput.permissionDecision,
    "deny",
  );
});

test("an event outside any workspace runs the guard with built-in defaults", () => {
  const w = world();
  const run = (command) =>
    w.spawn("claude", "pre-tool", bash(w, command, { cwd: w.home }), {
      cwd: w.home,
    });
  const denied = run("rm -rf /");
  assert.equal(denied.status, 0);
  assert.equal(
    parseOut(denied.stdout).hookSpecificOutput.permissionDecision,
    "deny",
  );
  assert.equal(run("git status").stdout, "");
});

test("garbage on stdin fails open with exit 0 and no output", () => {
  const w = world();
  for (const stdin of ["", "not json", '{"tool_input":']) {
    const result = w.spawn("antigravity", "pre-tool", stdin);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, w.silent("antigravity", "pre-tool"));
  }
});

test("bad arguments print usage and never touch stdout", () => {
  const w = world();
  for (const args of [
    ["hook"],
    ["hook", "--harness", "claude"],
    ["hook", "--harness", "nope", "--event", "stop"],
    ["hook", "--harness", "claude", "--event", "later"],
  ]) {
    const result = spawnSync(process.execPath, [agencyBin, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...w.env },
    });
    assert.equal(result.status, 2, args.join(" "));
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage: agency\.mjs hook/);
  }
});

test("hooks never write into the workspace", () => {
  const w = world();
  const listing = () => readdirSync(w.workspace, { recursive: true }).sort();
  const before = listing();
  w.spawn(
    "antigravity",
    "pre-tool",
    w.fixture("antigravity", "pre-tool-write-file"),
  );
  w.spawn(
    "claude",
    "post-tool",
    w.fixture("claude", "post-tool-write-comment"),
  );
  assert.deepEqual(listing(), before);
});
