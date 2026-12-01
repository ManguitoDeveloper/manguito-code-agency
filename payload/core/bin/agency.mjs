#!/usr/bin/env node
import { parseArgs } from "node:util";
import { sync } from "../lib/compiler/sync.mjs";
import { resolveWorkspace } from "../lib/compiler/workspace.mjs";

const usage = "Usage: agency.mjs sync [--workspace <dir>]\n";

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

function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { workspace: { type: "string" } },
  });
  if (positionals[0] !== "sync" || positionals.length !== 1) {
    process.stderr.write(usage);
    process.exitCode = 2;
    return;
  }
  runSync(values);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`agency: ${error.message}\n`);
  process.exitCode = 1;
}
