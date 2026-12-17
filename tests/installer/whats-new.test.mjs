import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { releaseRows, whatsNewLines } from "../../src/installer/whats-new.mjs";
import {
  clonePackage,
  diagramFiles,
  fakeFetcher,
  makeWorld,
  repoRelease,
} from "../helpers/mca-fixture.mjs";

const HEADING = "What's new in 0.3.0:";

describe("whatsNewLines", () => {
  const rows = [
    ["0.2.3", "0.3.0", true],
    ["0.2.3", "0.4.0", true],
    ["0.2.3", "0.2.3", false],
    ["0.3.0", "0.3.0", false],
    ["0.3.0", "0.3.1", false],
    ["0.3.0", "0.2.3", false],
    ["0.2.3+abc123", "0.3.0+def456", true],
    ["0.3.0+abc123", "0.3.0+def456", false],
    [null, "0.3.0", false],
    ["0.2.3", "not-a-version", false],
  ];
  for (const [from, to, shown] of rows) {
    test(`${from} to ${to} ${shown ? "prints" : "prints nothing"}`, () => {
      const lines = whatsNewLines(from, to);
      assert.equal(lines.length > 0, shown);
      for (const line of lines) assert.ok(line.startsWith(HEADING), line);
    });
  }
});

test("every row has a version, plain lines and a list of offers", () => {
  const versions = releaseRows().map((row) => row.version);
  assert.deepEqual([...new Set(versions)], versions);
  for (const row of releaseRows()) {
    assert.match(row.version, /^\d+\.\d+\.\d+$/);
    assert.ok(row.lines.length > 0);
    assert.ok(Array.isArray(row.offers));
    for (const line of row.lines) assert.doesNotMatch(line, /\n/);
  }
});

describe("upgrade and update print the release once", () => {
  let world;

  beforeEach(() => {
    world = makeWorld();
  });

  afterEach(() => world.cleanup());

  const release = () =>
    clonePackage(world.box, { lists: [repoRelease], version: "0.3.0" });

  test("a fresh init prints none", async () => {
    const result = await world.mca(["init", "--yes", "--no-third-party"]);
    assert.equal(result.code, 0, result.err);
    assert.doesNotMatch(result.out, /What's new/);
  });

  test("upgrade prints each line once per workspace", async () => {
    await world.mca(["init", "--yes", "--no-third-party"]);
    const first = await world.mca(["upgrade"], { packageRoot: release() });
    assert.equal(first.code, 0, first.err);
    const printed = first.out.split("\n").filter((l) => l.includes(HEADING));
    assert.equal(printed.length, releaseRows()[0].lines.length);
    assert.match(first.out, /Note: What's new in 0\.3\.0: the kit CLI/);
    const again = await world.mca(["upgrade"], { packageRoot: release() });
    assert.doesNotMatch(again.out, /What's new/);
  });

  test("update prints the same lines", async () => {
    await world.mca(["init", "--yes", "--no-third-party"]);
    const result = await world.mca(["update", "--yes"], {
      packageRoot: release(),
      fetcher: fakeFetcher({ files: diagramFiles() }),
    });
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /Note: What's new in 0\.3\.0: the kit CLI/);
  });
});
