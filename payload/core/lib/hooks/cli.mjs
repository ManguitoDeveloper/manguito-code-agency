import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { adapters, normalizedEvents } from "./adapters/index.mjs";
import { findWorkspace } from "./config.mjs";
import { diffComments } from "./diff.mjs";
import { runHook } from "./run.mjs";
import { runInSlot } from "./test-slot.mjs";

export const usage = [
  "agency.mjs hook --harness <id> --event <pre-tool|post-tool|prompt|stop|session-start>",
  "agency.mjs gate comments [--diff <repo> [base]]",
  "agency.mjs test-slot [--workspace <dir>] [--timeout <seconds>] -- <command...>",
].join("\n");

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

export function runHookCommand(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { harness: { type: "string" }, event: { type: "string" } },
  });
  if (!adapters[values.harness] || !normalizedEvents.includes(values.event)) {
    process.stderr.write(`Usage: ${usage.split("\n")[0]}\n`);
    return 2;
  }
  const out = runHook({
    harness: values.harness,
    event: values.event,
    stdin: readStdin(),
  });
  if (out !== "") process.stdout.write(out);
  return 0;
}

export function runGateCommand(argv) {
  const [name, ...rest] = argv;
  if (name !== "comments") {
    process.stderr.write(`Usage: ${usage.split("\n")[1]}\n`);
    return 2;
  }
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { diff: { type: "string" } },
  });
  if (
    positionals.length > 1 ||
    (values.diff === undefined && positionals.length > 0)
  ) {
    process.stderr.write(`Usage: ${usage.split("\n")[1]}\n`);
    return 2;
  }
  const result = diffComments({
    repo: values.diff ?? ".",
    base: positionals[0],
  });
  (result.code === 2 ? process.stderr : process.stdout).write(result.out);
  return result.code;
}

export async function runTestSlotCommand(argv) {
  const split = argv.indexOf("--");
  const head = split === -1 ? argv : argv.slice(0, split);
  const command = split === -1 ? [] : argv.slice(split + 1);
  const { values } = parseArgs({
    args: head,
    options: { workspace: { type: "string" }, timeout: { type: "string" } },
  });
  if (command.length === 0) {
    process.stderr.write(`Usage: ${usage.split("\n")[2]}\n`);
    return 2;
  }
  const workspace =
    values.workspace !== undefined
      ? resolve(values.workspace)
      : (findWorkspace([process.cwd()]) ?? process.cwd());
  const timeout =
    values.timeout === undefined ? undefined : Number(values.timeout) * 1000;
  return runInSlot({ workspace, command, timeoutMs: timeout });
}
