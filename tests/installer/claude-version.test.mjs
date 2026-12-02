import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  MIN_EXEC_FORM_VERSION,
  isOlder,
  parseVersion,
} from "../../payload/core/lib/doctor/claude-version.mjs";
import { makeWorld } from "../helpers/mca-fixture.mjs";

const parseTable = [
  ["a typical line", "2.1.139 (Claude Code)", "2.1.139"],
  ["a prefixed line", "claude 3.0.1\n", "3.0.1"],
  ["extra text", "v10.20.30-beta", "10.20.30"],
  ["no version", "command not found", null],
  ["empty", "", null],
];

for (const [name, text, expected] of parseTable) {
  test(`claude version parsing: ${name}`, () => {
    assert.equal(parseVersion(text), expected);
  });
}

const olderTable = [
  ["2.1.138", true],
  ["2.1.139", false],
  ["2.1.140", false],
  ["2.2.0", false],
  ["2.0.999", true],
  ["1.99.99", true],
  ["10.0.0", false],
];

for (const [version, expected] of olderTable) {
  test(`${version} against the exec-form minimum`, () => {
    assert.equal(isOlder(version, MIN_EXEC_FORM_VERSION), expected);
  });
}

let world;

beforeEach(async () => {
  world = makeWorld();
  await world.mca(["init", "--yes", "--no-third-party"]);
});

afterEach(() => world.cleanup());

function fakeClaude(output) {
  const dir = world.box.mkdir("fake-bin");
  const script = join(dir, "claude");
  writeFileSync(script, `#!/bin/sh\necho "${output}"\n`);
  chmodSync(script, 0o755);
  return dir;
}

const doctorTable = [
  ["an older release", "2.1.100 (Claude Code)", "WARN", /2\.1\.100.*2\.1\.139/],
  ["the minimum release", "2.1.139 (Claude Code)", "OK  ", /2\.1\.139/],
  ["a newer release", "3.0.0 (Claude Code)", "OK  ", /3\.0\.0/],
  ["output that is not a version", "hello", "OK  ", /not detected/],
];

for (const [name, output, status, message] of doctorTable) {
  test(
    `doctor reports the Claude Code version: ${name}`,
    { skip: process.platform === "win32" },
    async () => {
      const pathEnv = fakeClaude(output);
      const result = await world.mca(["doctor"], { pathOptions: { pathEnv } });
      const line = result.out
        .split("\n")
        .find((entry) => entry.slice(5).startsWith("claude-version:"));
      assert.ok(line, result.out);
      assert.equal(line.slice(0, 4), status);
      assert.match(line, message);
      assert.equal(result.code, 0, result.out);
    },
  );
}

test("doctor says the version is not detected when Claude Code is not on PATH", async () => {
  const result = await world.mca(["doctor"]);
  assert.match(result.out, /^OK {3}claude-version:.*not detected/m);
});
