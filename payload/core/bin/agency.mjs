#!/usr/bin/env node
import { parseArgs } from "node:util";
import { runMemoryCommand, usage as memoryUsage } from "../lib/memory/cli.mjs";
import { runDoctorCommand, usage as doctorUsage } from "../lib/doctor/cli.mjs";
import { runCostCommand, usage as costUsage } from "../lib/cost/cli.mjs";
import { runGitCommand, usage as gitUsage } from "../lib/git/cli.mjs";
import { runReportCommand, usage as reportUsage } from "../lib/report/cli.mjs";
import {
  askedUsage,
  parkUsage,
  runAskedCommand,
  runConsentCommand,
  runParkCommand,
  runSeeYaCommand,
  seeYaUsage,
  usage as consentUsage,
} from "../lib/state/cli.mjs";
import {
  impeccableUsage,
  runImpeccableCommand,
} from "../lib/state/impeccable-run.mjs";
import { stripUnprintable } from "../lib/printable.mjs";
import { sync } from "../lib/compiler/sync.mjs";
import { resolveWorkspace } from "../lib/compiler/workspace.mjs";
import {
  runGateCommand,
  runHookCommand,
  runTestSlotCommand,
  usage as hookUsage,
} from "../lib/hooks/cli.mjs";

const usage = `Usage: agency.mjs sync [--workspace <dir>]\n       ${doctorUsage}\n       ${hookUsage.split("\n").join("\n       ")}\n       ${memoryUsage.split("\n").join("\n       ")}\n       ${reportUsage.split("\n").join("\n       ")}\n       ${consentUsage}\n       ${costUsage}\n       ${seeYaUsage}\n       ${parkUsage}\n       ${askedUsage}\n       ${gitUsage}\n       ${impeccableUsage}\n`;

function runSync(options) {
  const workspace = resolveWorkspace({
    workspace: options.workspace,
    cwd: process.cwd(),
  });
  const result = sync({ workspace });
  const lines = [
    ...result.written.map((path) => `wrote ${path}`),
    ...result.unchanged.map((path) => `unchanged ${path}`),
    ...result.skipped.map((s) => `skipped ${s.path}: ${s.reason}`),
    `AGENTS.md block: ${result.blockBytes} bytes`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  if (result.skipped.some((s) => s.refused)) {
    process.exitCode = 1;
  }
}

function runSyncCommand(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { workspace: { type: "string" } },
  });
  if (positionals.length !== 0) {
    process.stderr.write(usage);
    return 2;
  }
  runSync(values);
  return process.exitCode ?? 0;
}

const commands = {
  sync: runSyncCommand,
  doctor: runDoctorCommand,
  hook: runHookCommand,
  gate: runGateCommand,
  "test-slot": runTestSlotCommand,
  memory: runMemoryCommand,
  report: runReportCommand,
  consent: runConsentCommand,
  "see-ya": runSeeYaCommand,
  park: runParkCommand,
  cost: runCostCommand,
  asked: runAskedCommand,
  git: runGitCommand,
  impeccable: runImpeccableCommand,
};

async function main(argv) {
  const [name, ...rest] = argv;
  const run = Object.hasOwn(commands, name) ? commands[name] : null;
  if (run === null) {
    process.stderr.write(usage);
    return 2;
  }
  return run(rest);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`agency: ${stripUnprintable(error.message)}\n`);
  process.exitCode = 1;
}
