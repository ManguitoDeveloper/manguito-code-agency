#!/usr/bin/env node
import { nodeVersionProblem } from "../src/node-version.mjs";

const problem = nodeVersionProblem();
if (problem === null) {
  const { run } = await import("../src/cli.mjs");
  process.exitCode = await run(process.argv.slice(2));
} else {
  process.stderr.write(`${problem}\n`);
  process.exitCode = 1;
}
