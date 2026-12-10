import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { agencyBin } from "./compiler-fixture.mjs";
import { psQuote } from "./guard-tables.mjs";

export const HOOK_KILL_MS = 5000;
export const HOOK_BUDGET_MS = 4500;

const SHAPES = {
  "claude-bash": (world, command) => ({
    harness: "claude",
    stdin: world.fixture("claude", "pre-tool-bash", {
      cwd: world.workspace,
      tool_input: { command },
    }),
  }),
  "claude-powershell": (world, command) => ({
    harness: "claude",
    stdin: world.fixture("claude", "pre-tool-bash", {
      tool_name: "PowerShell",
      cwd: world.workspace,
      tool_input: { command },
    }),
  }),
  "claude-write": (world, content) => ({
    harness: "claude",
    stdin: world.fixture("claude", "pre-tool-write", {
      tool_input: {
        file_path: join(world.workspace, "alpha", "src", "feature.mjs"),
        content,
      },
    }),
  }),
  antigravity: (world, command) => ({
    harness: "antigravity",
    stdin: world.fixture("antigravity", "pre-tool-run-command", {
      cwd: world.workspace,
      toolCall: {
        id: "x",
        name: "run_command",
        args: { CommandLine: command },
      },
    }),
  }),
};

export const SPAWNED_PATHS = Object.keys(SHAPES).filter(
  (path) => path !== "claude-write",
);

function decisionOf(stdout) {
  if (stdout === "") return "empty";
  const parsed = JSON.parse(stdout);
  return (
    parsed.hookSpecificOutput?.permissionDecision ??
    parsed.decision ??
    "unknown"
  );
}

export function spawnGuard(world, path, command, env = {}) {
  const { harness, stdin } = SHAPES[path](world, command);
  const started = process.hrtime.bigint();
  const result = spawnSync(
    process.execPath,
    [agencyBin, "hook", "--harness", harness, "--event", "pre-tool"],
    {
      cwd: world.workspace,
      input: stdin,
      encoding: "utf8",
      timeout: HOOK_KILL_MS,
      killSignal: "SIGKILL",
      env: { ...process.env, ...world.env, ...env },
    },
  );
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return {
    killed: result.error?.code === "ETIMEDOUT" || result.signal !== null,
    status: result.status,
    decision: decisionOf(result.stdout ?? ""),
    ms,
    stderr: result.stderr ?? "",
  };
}

export function assertSpawnedDecision(
  world,
  path,
  command,
  expected,
  env = {},
) {
  const result = spawnGuard(world, path, command, env);
  assert.equal(result.killed, false, `${path} killed at the hook timeout`);
  assert.ok(result.ms < HOOK_BUDGET_MS, `${path} took ${result.ms} ms`);
  assert.equal(result.decision, expected, `${path}: ${command}`);
  return result;
}

export function spawnedCases(world, rows) {
  for (const path of SPAWNED_PATHS) {
    for (const [name, command, expected] of rows) {
      test(`${path}: ${name} inside the kill budget`, () => {
        const sent =
          path === "claude-powershell"
            ? `bash -c ${psQuote(command)}`
            : command;
        assertSpawnedDecision(world, path, sent, expected);
      });
    }
  }
}
