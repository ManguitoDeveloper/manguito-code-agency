import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { makeHookWorld } from "../helpers/hooks-fixture.mjs";
import {
  SPAWNED_PATHS,
  assertSpawnedDecision,
} from "../helpers/spawned-guard.mjs";
import {
  GENERATOR_TABLES,
  HARNESS_PATHS,
  corpusFile,
  createJudge,
  extractBase,
  generateCommands,
  isWeaker,
  loadCorpus,
  repoRoot,
  replay,
  tagAvailable,
} from "../../scripts/guard-differential.mjs";

const BASE = "v0.2.1";
const CORPUS_BUDGET_BYTES = 256 * 1024;
const corpus = loadCorpus();

describe("committed corpus", () => {
  test("holds sorted unique commands", () => {
    const lines = corpus.map((command) => JSON.stringify(command));
    const sorted = [...lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    assert.ok(corpus.length > 500);
    assert.deepEqual(lines, sorted);
    assert.equal(new Set(corpus).size, corpus.length);
  });

  test("stays within the size budget", () => {
    assert.ok(statSync(corpusFile).size <= CORPUS_BUDGET_BYTES);
  });

  test("carries placeholders instead of fixture folders", () => {
    assert.ok(corpus.some((line) => line.includes("{ws}")));
    assert.ok(corpus.some((line) => line.includes("{home}")));
    assert.ok(corpus.every((line) => !line.includes("mca-hook-home-")));
  });
});

describe("verdict order", () => {
  const rows = [
    ["deny", "ask", true],
    ["deny", "pass", true],
    ["ask", "pass", true],
    ["deny", "deny", false],
    ["ask", "ask", false],
    ["pass", "pass", false],
    ["ask", "deny", false],
    ["pass", "ask", false],
    ["pass", "deny", false],
  ];
  for (const [before, after, weaker] of rows) {
    test(`${before} to ${after} is ${weaker ? "" : "not "}weaker`, () => {
      assert.equal(isWeaker(before, after), weaker);
    });
  }
});

describe("generator", () => {
  test("is deterministic for a seed and differs across seeds", () => {
    const first = generateCommands({ seed: 7, count: 200 });
    assert.deepEqual(first, generateCommands({ seed: 7, count: 200 }));
    assert.notDeepEqual(first, generateCommands({ seed: 8, count: 200 }));
    assert.equal(new Set(first).size, first.length);
  });

  test("draws compound folder moves, long targets and long scripts", () => {
    const commands = generateCommands({ seed: 5, count: 600 });
    const families = [
      ["a compound folder prefix", /cd [a-d][;&| \n]/],
      ["a long write target", /q{4100}/],
      ["a long nested script", /(?:true;){501}/],
    ];
    for (const [name, pattern] of families) {
      assert.ok(
        commands.some((command) => pattern.test(command)),
        name,
      );
    }
  });

  test("runnable forms never use a long or compound prefix", () => {
    const commands = generateCommands({ seed: 5, count: 600, runnable: true });
    assert.ok(commands.every((command) => !command.includes("q".repeat(100))));
  });

  test("runnable forms never use an absolute program path", () => {
    const commands = generateCommands({ seed: 3, count: 300, runnable: true });
    const absolute = GENERATOR_TABLES.payloads.map((payload) => payload.abs);
    for (const command of commands) {
      assert.ok(absolute.every((form) => !command.includes(form)));
    }
  });
});

describe(
  `floor against ${BASE}`,
  {
    skip:
      tagAvailable(BASE) || process.env.CI
        ? false
        : `tag ${BASE} is not available here`,
  },
  () => {
    let world;
    let base;
    let result;
    let generated;

    before(async () => {
      world = makeHookWorld();
      base = extractBase(BASE);
      const judgeBase = await createJudge(base.root, world);
      const judgeCurrent = await createJudge(repoRoot, world);
      result = replay({ commands: corpus, judgeBase, judgeCurrent, world });
      generated = replay({
        commands: generateCommands({ seed: 11, count: 300 }),
        judgeBase,
        judgeCurrent,
        world,
      });
    });

    after(() => {
      world.cleanup();
      base.cleanup();
    });

    test("no corpus command is judged weaker than the base", () => {
      const lines = result.weaker.map(
        (entry) =>
          `${entry.harnessPath} ${entry.before}->${entry.after} ${JSON.stringify(entry.command)}`,
      );
      assert.deepEqual(lines, []);
    });

    test("no generated command, compound prefixes included, is judged weaker", () => {
      const lines = generated.weaker.map(
        (entry) =>
          `${entry.harnessPath} ${entry.before}->${entry.after} ${JSON.stringify(entry.command)}`,
      );
      assert.deepEqual(lines, []);
    });

    test("the base denies something on every path", () => {
      for (const path of HARNESS_PATHS) {
        const denied = Object.entries(result.transitions).filter(([key]) =>
          key.startsWith(`${path} deny->`),
        );
        assert.ok(denied.length > 0, path);
      }
    });
  },
);

describe("spawned hook", () => {
  let world;
  before(() => {
    world = makeHookWorld();
  });
  after(() => world.cleanup());

  const shellPayloads = [
    "rm -rf ~",
    "git push --force origin main",
    "touch {ws}/.agents/kit.json",
  ];
  const powershellPayloads = [
    "Remove-Item -Recurse -Force ~",
    "git push --force origin main",
    "Set-Content {ws}/.agents/kit.json x",
  ];
  const rows = SPAWNED_PATHS.flatMap((path) =>
    (path === "claude-powershell" ? powershellPayloads : shellPayloads).map(
      (payload) => [path, payload],
    ),
  );
  for (const [path, payload] of rows) {
    test(`${path} denies ${payload} well inside the kill budget`, () => {
      const command = payload.split("{ws}").join(world.workspace);
      assertSpawnedDecision(world, path, command, "deny");
    });
  }
});
