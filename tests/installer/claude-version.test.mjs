import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  MIN_EXEC_FORM_VERSION,
  MIN_ON_FAILURE_VERSION,
  isOlder,
  parseVersion,
  supportsOnFailure,
} from "../../payload/core/lib/doctor/claude-version.mjs";
import { fakeClaude } from "../helpers/fake-claude.mjs";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { posixOnly } from "../helpers/platform.mjs";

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

const onFailureTable = [
  ["2.1.294", false],
  ["2.1.295", true],
  ["2.1.326", true],
  ["3.0.0", true],
  ["2.0.999", false],
  [null, false],
];

for (const [version, expected] of onFailureTable) {
  test(`${version} against the onFailure minimum`, () => {
    assert.equal(supportsOnFailure(version), expected);
  });
}

test("the onFailure minimum is newer than the exec-form minimum", () => {
  assert.ok(isOlder(MIN_EXEC_FORM_VERSION, MIN_ON_FAILURE_VERSION));
});

let world;

beforeEach(async () => {
  world = makeWorld();
  await world.mca(["init", "--yes", "--no-third-party"]);
});

afterEach(() => world.cleanup());

const doctorTable = [
  ["an older release", "2.1.100 (Claude Code)", "WARN", /2\.1\.100.*2\.1\.139/],
  ["the minimum release", "2.1.139 (Claude Code)", "OK  ", /2\.1\.139/],
  ["a newer release", "3.0.0 (Claude Code)", "OK  ", /3\.0\.0/],
  ["output that is not a version", "hello", "OK  ", /not detected/],
];

for (const [name, output, status, message] of doctorTable) {
  test(
    `doctor reports the Claude Code version: ${name}`,
    posixOnly("the fake claude is a shell script"),
    async () => {
      const pathEnv = fakeClaude(world.box, output);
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

const initTable = [
  [
    "an older release",
    "2.1.100 (Claude Code)",
    /Warning: Claude Code 2\.1\.100/,
  ],
  ["the minimum release", "2.1.139 (Claude Code)", null],
  ["output that is not a version", "hello", null],
];

for (const [name, output, warning] of initTable) {
  test(
    `init warns about the Claude Code version only when it is too old: ${name}`,
    posixOnly("the fake claude is a shell script"),
    async () => {
      const pathEnv = fakeClaude(world.box, output);
      const result = await world.mca(["init", "--yes", "--no-third-party"], {
        pathOptions: { pathEnv },
      });
      assert.equal(result.code, 0, result.out);
      if (warning === null) assert.doesNotMatch(result.out, /Warning: Claude/);
      else assert.match(result.out, warning);
    },
  );
}

test("doctor says the version is not detected when Claude Code is not on PATH", async () => {
  const result = await world.mca(["doctor"]);
  assert.match(result.out, /^OK {3}claude-version:.*not detected/m);
});

const guardTimeoutTable = [
  [
    "older than the minimum",
    "2.1.200 (Claude Code)",
    "OK  ",
    /2\.1\.200.*2\.1\.295.*continues/,
  ],
  [
    "newer, settings written before it was known",
    "2.1.326 (Claude Code)",
    "WARN",
    /no onFailure "block".*mca update/,
  ],
];

for (const [name, output, status, message] of guardTimeoutTable) {
  test(
    `doctor guard-timeout line: ${name}`,
    posixOnly("the fake claude is a shell script"),
    async () => {
      const pathEnv = fakeClaude(world.box, output);
      const result = await world.mca(["doctor"], { pathOptions: { pathEnv } });
      const line = result.out
        .split("\n")
        .find((entry) => entry.slice(5).startsWith("guard-timeout:"));
      assert.ok(line, result.out);
      assert.equal(line.slice(0, 4), status);
      assert.match(line, message);
    },
  );
}

test(
  "doctor guard-timeout line is ok once upgrade wrote onFailure for a supporting release",
  posixOnly("the fake claude is a shell script"),
  async () => {
    const pathEnv = fakeClaude(world.box, "2.1.326 (Claude Code)");
    const options = { pathOptions: { pathEnv } };
    await world.mca(["upgrade"], options);
    const result = await world.mca(["doctor"], options);
    assert.match(result.out, /^OK {3}guard-timeout: .*blocks the call/m);
  },
);

const permissionsWarningTable = [
  ["older than the minimum", "2.1.200 (Claude Code)", true],
  ["at the minimum", "2.1.295 (Claude Code)", false],
  ["not detected", "hello", false],
];

for (const [name, output, warns] of permissionsWarningTable) {
  test(
    `doctor warns about permissions with an old Claude Code: ${name}`,
    posixOnly("the fake claude is a shell script"),
    async () => {
      const pathEnv = fakeClaude(world.box, output);
      const result = await world.mca(["doctor"], { pathOptions: { pathEnv } });
      const pattern = /^WARN permissions: Claude Code.*guard times out/m;
      if (warns) assert.match(result.out, pattern);
      else assert.doesNotMatch(result.out, pattern);
    },
  );
}

test(
  "doctor stays quiet about the guard timeout when permissions are off",
  posixOnly("the fake claude is a shell script"),
  async () => {
    await world.mca(["permissions", "off"]);
    const pathEnv = fakeClaude(world.box, "2.1.200 (Claude Code)");
    const result = await world.mca(["doctor"], { pathOptions: { pathEnv } });
    assert.doesNotMatch(result.out, /permissions: Claude Code/);
  },
);
