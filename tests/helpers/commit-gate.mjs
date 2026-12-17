import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeHookWorld, parseOut } from "./hooks-fixture.mjs";

function claudeResult(output) {
  const parsed = parseOut(output);
  const specific = parsed?.hookSpecificOutput;
  return {
    decision: specific?.permissionDecision ?? "pass",
    text:
      specific?.permissionDecisionReason ?? specific?.additionalContext ?? "",
  };
}

function antigravityResult(output) {
  const parsed = JSON.parse(output);
  const decision = parsed.decision === "allow" ? "pass" : parsed.decision;
  return { decision, text: parsed.reason ?? "" };
}

export function commitWorld(options = {}) {
  const world = makeHookWorld(options);
  const put = (rel, text) => {
    const abs = join(world.workspace, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
    return abs;
  };
  const gitDir = (name) =>
    mkdirSync(join(world.workspace, name, ".git"), { recursive: true });
  gitDir("beta");
  gitDir("gamma");
  const alpha = join(world.workspace, "alpha");
  const judges = {
    "Claude bash": (command, cwd = alpha, extraEnv = {}) =>
      claudeResult(
        world.run(
          "claude",
          "pre-tool",
          world.fixture("claude", "pre-tool-bash", {
            cwd,
            tool_input: { command },
          }),
          extraEnv,
        ),
      ),
    "Claude PowerShell": (command, cwd = alpha, extraEnv = {}) =>
      claudeResult(
        world.run(
          "claude",
          "pre-tool",
          world.fixture("claude", "pre-tool-bash", {
            tool_name: "PowerShell",
            cwd,
            tool_input: { command },
          }),
          extraEnv,
        ),
      ),
    Antigravity: (command, cwd = alpha, extraEnv = {}) =>
      antigravityResult(
        world.run(
          "antigravity",
          "pre-tool",
          world.fixture("antigravity", "pre-tool-run-command", {
            cwd,
            toolCall: {
              id: "call-1",
              name: "run_command",
              args: { CommandLine: command },
            },
          }),
          extraEnv,
        ),
      ),
  };
  return { world, put, alpha, judges };
}

export const BASH_PATHS = ["Claude bash", "Antigravity"];
