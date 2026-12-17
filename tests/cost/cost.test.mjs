import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  closeSync,
  mkdirSync,
  openSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  agentCall,
  agentResult,
  assistantUsage,
  usageBlock,
} from "../helpers/transcript-turn.mjs";
import {
  NOW,
  OTHER_SESSION,
  SESSION,
  makeWorld,
  projectDir,
  runCost,
  runJson,
  writeAgent,
  writeMain,
} from "../helpers/cost-world.mjs";
import { posixOnly } from "../helpers/platform.mjs";
import { repoRoot } from "../helpers/mca-fixture.mjs";

let world;
beforeEach(() => {
  world = makeWorld();
});
afterEach(() => rmSync(world.root, { recursive: true, force: true }));

const turn = (id, usage, extra = {}) =>
  assistantUsage({ id, usage: usageBlock(...usage), ...extra });

function both(deps) {
  return { data: runJson(world, deps).data, out: runCost(world, [], deps).out };
}

function rowsByWho(data) {
  return Object.fromEntries(data.rows.map((row) => [row.who, row]));
}

describe("rows and sums", () => {
  test("lead and two subagents are summed with exact numbers", () => {
    writeMain(world, [turn("m1", [100, 50, 1000, 10, 20])]);
    writeAgent(
      world,
      "aaaaaaaa11112222",
      [turn("a1", [1, 2, 3, 4, 5]), turn("a2", [10, 20, 30, 40, 50])],
      {
        agentType: "feature-engineer",
        description: "Build O2",
        finished: true,
      },
    );
    writeAgent(world, "bbbbbbbb33334444", [turn("b1", [7, 8, 9, 0, 0])], {
      agentType: "planner",
      description: "Plan it",
      finished: false,
    });
    const { code, data } = runJson(world);
    assert.equal(code, 0);
    const rows = rowsByWho(data);
    assert.deepEqual(rows.lead.lines[0].tokens, {
      input: 100,
      cacheWrite: 30,
      cacheRead: 1000,
      output: 50,
    });
    assert.deepEqual(
      rows["feature-engineer aaaaaaaa Build O2"].lines[0].tokens,
      {
        input: 11,
        cacheWrite: 99,
        cacheRead: 33,
        output: 22,
      },
    );
    assert.deepEqual(rows["planner bbbbbbbb Plan it"].lines[0].tokens, {
      input: 7,
      cacheWrite: 0,
      cacheRead: 9,
      output: 8,
    });
    assert.equal(data.subagents, 2);
    assert.equal(data.running, 1);
  });

  const dedupe = [
    [
      "one message id repeated per content block",
      [turn("m1", [5, 5]), turn("m1", [5, 5]), turn("m1", [5, 5])],
      { input: 5, output: 5 },
    ],
    [
      "request id when there is no message id",
      [
        assistantUsage({ requestId: "r1", usage: usageBlock(3, 4) }),
        assistantUsage({ requestId: "r1", usage: usageBlock(3, 4) }),
      ],
      { input: 3, output: 4 },
    ],
    [
      "synthetic entries carry nothing",
      [turn("m1", [5, 5]), turn("m2", [900, 900], { model: "<synthetic>" })],
      { input: 5, output: 5 },
    ],
    [
      "entries without any id each count",
      [
        assistantUsage({ usage: usageBlock(1, 1) }),
        assistantUsage({ usage: usageBlock(1, 1) }),
      ],
      { input: 2, output: 2 },
    ],
  ];
  for (const [name, entries, expected] of dedupe) {
    test(`dedupe: ${name}`, () => {
      writeMain(world, entries);
      const { data } = runJson(world);
      const { tokens } = data.rows[0].lines[0];
      assert.equal(tokens.input, expected.input);
      assert.equal(tokens.output, expected.output);
    });
  }

  test("old layout: sidechain entries in the main file group by agent id", () => {
    writeMain(world, [
      turn("m1", [1, 1]),
      turn("s1", [2, 2], { sidechain: true, agentId: "cccccccc55556666" }),
      turn("s2", [3, 3], { sidechain: true, agentId: "cccccccc55556666" }),
    ]);
    const { data } = runJson(world);
    const rows = rowsByWho(data);
    assert.equal(rows.lead.lines[0].tokens.input, 1);
    assert.equal(rows["subagent cccccccc"].lines[0].tokens.input, 5);
  });

  const labels = [
    [
      "the Agent call names type and description when there is no meta",
      [
        agentCall("t1", "reviewer", "Check it"),
        agentResult("t1", "dddddddd77778888"),
      ],
      "reviewer dddddddd Check it",
    ],
    ["neither meta nor call", [], "subagent dddddddd"],
  ];
  for (const [name, extra, label] of labels) {
    test(`label: ${name}`, () => {
      writeMain(world, [turn("m1", [1, 1]), ...extra]);
      writeAgent(world, "dddddddd77778888", [turn("d1", [4, 4])]);
      const { data } = runJson(world);
      assert.ok(rowsByWho(data)[label], Object.keys(rowsByWho(data)).join(","));
    });
  }

  test("a description is cut at 48 characters and control characters go", () => {
    writeMain(world, [turn("m1", [1, 1])]);
    writeAgent(world, "eeeeeeee99990000", [turn("e1", [4, 4])], {
      agentType: "planner",
      description: `A\u001b[31mB${"x".repeat(80)}`,
      finished: true,
    });
    const { data } = runJson(world);
    const who = data.rows.find((row) => !row.lead).who;
    assert.equal(who, `planner eeeeeeee A[31mB${"x".repeat(48 - 6)}`);
  });
});

describe("order and models", () => {
  test("rows rank by cost, highest first, and two models print two lines", () => {
    writeMain(world, [
      turn("m1", [0, 100000]),
      turn("m2", [0, 1000000], { model: "claude-haiku-4-5" }),
    ]);
    writeAgent(world, "ffffffff11112222", [turn("f1", [0, 1000000])], {
      agentType: "planner",
      finished: true,
    });
    const { data, code } = runJson(world);
    assert.equal(code, 0);
    assert.deepEqual(
      data.rows.map((row) => row.who),
      ["planner ffffffff", "lead"],
    );
    assert.equal(data.rows[0].costUsd, 20);
    assert.deepEqual(
      data.rows[1].lines.map((line) => line.model),
      ["claude-haiku-4-5", "claude-opus-5-5"],
    );
    const text = runCost(world).out.split("\n");
    assert.ok(text.some((line) => line.startsWith("planner ffffffff")));
    assert.equal(text.filter((line) => line.includes("claude-")).length, 3);
  });
});

describe("prices", () => {
  const priced = [
    ["input", "claude-opus-5-5", [1e6, 0, 0, 0, 0], 4],
    ["output", "claude-opus-5-5", [0, 1e6, 0, 0, 0], 20],
    ["cache read", "claude-opus-5-5", [0, 0, 1e6, 0, 0], 0.2],
    ["cache write 5m", "claude-opus-5-5", [0, 0, 0, 1e6, 0], 5],
    ["cache write 1h", "claude-opus-5-5", [0, 0, 0, 0, 1e6], 8],
    ["dated id", "claude-sonnet-5-5-20260101", [1e6, 0, 0, 0, 0], 2],
    ["older opus", "claude-opus-4-5", [1e6, 0, 0, 0, 0], 5],
    [
      "opus 4 does not swallow 4.5",
      "claude-opus-4-20250514",
      [1e6, 0, 0, 0, 0],
      15,
    ],
    ["small prompt on haiku 5.5", "claude-haiku-5-5", [1e5, 0, 0, 0, 0], 0.01],
    [
      "long prompt on haiku 5.5",
      "claude-haiku-5-5",
      [100001, 0, 0, 0, 0],
      0.0500005,
    ],
  ];
  for (const [name, model, tokens, usd] of priced) {
    test(`price: ${name}`, () => {
      writeMain(world, [turn("m1", tokens, { model })]);
      const { data } = runJson(world);
      assert.ok(Math.abs(data.rows[0].costUsd - usd) < 1e-9);
    });
  }

  test("fast mode uses the fast rates", () => {
    const entry = turn("m1", [1e6, 1e6]);
    entry.message.usage.speed = "fast";
    writeMain(world, [entry]);
    const { data } = runJson(world);
    assert.equal(data.rows[0].costUsd, 8 + 40);
  });

  test("a model outside the table shows tokens only and a question mark", () => {
    writeMain(world, [
      turn("m1", [1000, 2000], { model: "claude-nova-9" }),
      turn("m2", [0, 1e6]),
    ]);
    const { data } = runJson(world);
    assert.equal(data.rows[0].costUsd, null);
    assert.equal(data.total.costUsd, null);
    assert.equal(data.total.knownCostUsd, 20);
    const text = runCost(world).out;
    assert.match(text, /claude-nova-9\s+\|\s+1\.0k\/0\/0\/2\.0k\s+\|\s+\?/);
    assert.match(text, /\$20\.00 \+ \?/);
    assert.match(text, /\? = model not in the price table/);
  });

  test("the footer names the price date and says it is not a bill", () => {
    writeMain(world, [turn("m1", [1, 1])]);
    assert.match(
      runCost(world).out,
      /API-equivalent estimate \(prices as of \d{4}-\d{2}-\d{2}\), not your bill\./,
    );
  });
});

describe("limits", () => {
  const stamp = (hours, minutes = 0) =>
    new Date(NOW - hours * 3600e3 - minutes * 60e3).toISOString();

  function seed({ chatAt, otherAt, olderAt }) {
    writeMain(world, [turn("c1", [0, 1e6], { at: chatAt })]);
    const others = [turn("o1", [0, 3e6], { at: otherAt })];
    if (olderAt !== undefined)
      others.push(turn("o0", [0, 1e6], { at: olderAt }));
    others.push(turn("c1", [0, 1e6], { at: chatAt }));
    writeMain(world, others, { session: OTHER_SESSION, project: "-other" });
  }

  test("this chat's share is cost-weighted over every local chat", () => {
    seed({ chatAt: stamp(2, 30), otherAt: stamp(2, 15), olderAt: stamp(8) });
    const { data, out } = both();
    assert.equal(data.share.windowShare, 0.25);
    assert.equal(data.share.weekShare, 0.2);
    assert.equal(data.share.limitPercent, null);
    assert.equal(
      data.share.windowStartedAt,
      new Date(NOW - 3 * 3600e3).toISOString(),
    );
    assert.match(
      out,
      /This chat: ≈25% of your local usage in this 5-hour window/,
    );
    assert.match(out, /≈20% in the last 7 days; the limit % needs \/usage/);
  });

  test("a message another chat copied is counted once, for this chat", () => {
    seed({ chatAt: stamp(2, 30), otherAt: stamp(2, 15) });
    assert.equal(runJson(world).data.share.windowShare, 0.25);
  });

  test("with nothing in the last five hours there is no active window", () => {
    seed({ chatAt: stamp(30), otherAt: stamp(29) });
    const { data, out } = both();
    assert.equal(data.share.windowStartedAt, null);
    assert.equal(data.share.windowShare, null);
    assert.match(
      out,
      /This chat: no active 5-hour window, ≈25% in the last 7 days/,
    );
  });

  test("chats older than a week do not count", () => {
    seed({ chatAt: stamp(2), otherAt: stamp(9 * 24) });
    assert.equal(runJson(world).data.share.weekShare, 1);
  });
});

describe("session and locating", () => {
  const refusals = [
    [
      "no session id",
      { CLAUDE_CODE_SESSION_ID: undefined },
      /not available here/,
    ],
    [
      "a malformed id",
      { CLAUDE_CODE_SESSION_ID: "../../etc/passwd" },
      /not a session id/,
    ],
  ];
  for (const [name, env, message] of refusals) {
    test(`refused: ${name}`, () => {
      writeMain(world, [turn("m1", [1, 1])]);
      const result = runCost(world, [], { env: { ...world.env, ...env } });
      assert.equal(result.code, 1);
      assert.match(result.err, message);
      assert.equal(result.out, "");
    });
  }

  test("a positional argument is a usage error", () => {
    const result = runCost(world, ["/tmp/x.jsonl"]);
    assert.equal(result.code, 2);
    assert.match(result.err, /Usage: agency\.mjs cost \[--json\]/);
  });

  test("two transcripts of the same id under two projects are refused with the count", () => {
    writeMain(world, [turn("m1", [1, 1])], { project: "-one" });
    writeMain(world, [turn("m1", [1, 1])], { project: "-two" });
    const result = runCost(world);
    assert.equal(result.code, 1);
    assert.match(result.err, /found 2/);
  });

  const finders = [
    ["the name derived from the working directory", "-derived", "/derived", {}],
    [
      "the project folder name variable",
      "named-by-env",
      "/elsewhere",
      { CLAUDE_CODE_PROJECT_DIR_NAME: "named-by-env" },
    ],
    ["a scan of the projects folder", "-anywhere", "/elsewhere", {}],
  ];
  for (const [name, project, cwd, env] of finders) {
    test(`found by ${name}`, () => {
      writeMain(world, [turn("m1", [9, 9])], { project });
      const result = runJson(world, { cwd, env: { ...world.env, ...env } });
      assert.equal(result.code, 0);
      assert.equal(result.data.rows[0].lines[0].tokens.input, 9);
    });
  }

  test("no transcript is refused with a zero count", () => {
    const result = runCost(world);
    assert.equal(result.code, 1);
    assert.match(result.err, /found 0/);
  });
});

describe("bad input", () => {
  const unusable = [
    ["negative", -1],
    ["fractional", 1.5],
    ["a string", "12"],
    ["over 10^10", 1e10 + 1],
    ["null", null],
  ];
  for (const [name, value] of unusable) {
    test(`a ${name} count skips the entry and counts it`, () => {
      const bad = turn("m2", [1, 1]);
      bad.message.usage.input_tokens = value;
      writeMain(world, [turn("m1", [5, 5]), bad]);
      const { data } = runJson(world);
      assert.equal(data.rows[0].lines[0].tokens.input, 5);
      assert.equal(data.skipped.invalid, 1);
    });
  }

  test("a model name with odd characters becomes other", () => {
    writeMain(world, [turn("m1", [1, 1], { model: "Bad Model!" })]);
    assert.equal(runJson(world).data.rows[0].lines[0].model, "other");
  });

  test("a line that is not JSON is ignored", () => {
    const path = writeMain(world, [turn("m1", [5, 5])]);
    writeFileSync(path, '{"usage" broken\n', { flag: "a" });
    assert.equal(runJson(world).data.rows[0].lines[0].tokens.input, 5);
  });

  test("a line over 16 MiB is skipped and counted", () => {
    const path = writeMain(world, [turn("m1", [5, 5])]);
    const big = `{"usage":"${"x".repeat(17 * 1024 * 1024)}"}\n`;
    writeFileSync(path, big, { flag: "a" });
    const { data } = runJson(world);
    assert.equal(data.rows[0].lines[0].tokens.input, 5);
    assert.equal(data.skipped.skippedLines, 1);
  });

  test("a lowered file cap prints partial and keeps the totals so far", () => {
    writeMain(world, [turn("m1", [5, 5]), turn("m2", [6, 6])]);
    const { data, out } = both({ limits: { maxFileBytes: 300 } });
    assert.deepEqual(data.partial, ["file-size"]);
    assert.match(out, /partial: file-size/);
  });

  test("a lowered total cap prints partial", () => {
    writeMain(world, [turn("m1", [5, 5])]);
    const { data } = runJson(world, { limits: { totalBytes: 10 } });
    assert.deepEqual(data.partial, ["total-size"]);
  });

  test("an expired clock prints partial", () => {
    writeMain(world, [turn("m1", [5, 5])]);
    let calls = 0;
    const now = () => {
      calls += 1;
      return calls <= 2 ? NOW : NOW + 60000;
    };
    const { data } = runJson(world, { now });
    assert.deepEqual(data.partial, ["time"]);
  });
});

describe("what it never prints", () => {
  const MARKER = "SECRET-MARKER-7f3a";
  const HOME_PATH = "/home-dir/private/files";

  test("no message text, tool data, paths or full ids reach the output", () => {
    const secretTurn = assistantUsage({
      id: "m1",
      usage: usageBlock(10, 10),
      content: [
        { type: "text", text: `${MARKER} ${HOME_PATH}` },
        {
          type: "tool_use",
          id: "t1",
          name: "Bash",
          input: { command: `cat ${HOME_PATH}/${MARKER}` },
        },
      ],
    });
    const secretResult = {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            content: `${MARKER} ${HOME_PATH}`,
          },
        ],
      },
    };
    writeMain(world, [
      secretTurn,
      secretResult,
      agentCall("t2", "planner", "Plan"),
      agentResult("t2", "abababab12121212"),
    ]);
    writeAgent(world, "abababab12121212", [secretTurn], {
      agentType: "planner",
      finished: true,
    });
    for (const argv of [[], ["--json"]]) {
      const { out, err } = runCost(world, argv);
      const everything = `${out}${err}`;
      for (const forbidden of [
        MARKER,
        HOME_PATH,
        SESSION,
        world.root,
        "abababab12121212",
        ".jsonl",
      ]) {
        assert.ok(!everything.includes(forbidden), `printed ${forbidden}`);
      }
      assert.ok(everything.includes(SESSION.slice(0, 8)));
    }
  });
});

describe("unsafe files", () => {
  test(
    "a symlinked main transcript is refused",
    posixOnly("links and FIFOs"),
    () => {
      const dir = projectDir(world);
      const real = join(world.root, "real.jsonl");
      writeFileSync(real, "");
      symlinkSync(real, join(dir, `${SESSION}.jsonl`));
      const result = runCost(world);
      assert.equal(result.code, 1);
      assert.match(result.err, /found 0/);
    },
  );

  test(
    "a symlinked subagent transcript is left out",
    posixOnly("links and FIFOs"),
    () => {
      writeMain(world, [turn("m1", [1, 1])]);
      const dir = join(projectDir(world), SESSION, "subagents");
      mkdirSync(dir, { recursive: true });
      const real = join(world.root, "real.jsonl");
      writeFileSync(real, `${JSON.stringify(turn("z1", [999, 999]))}\n`);
      symlinkSync(real, join(dir, "agent-linked.jsonl"));
      const { data } = runJson(world);
      assert.equal(data.subagents, 0);
    },
  );

  test(
    "a FIFO as a transcript never hangs the command",
    posixOnly("links and FIFOs"),
    () => {
      const dir = projectDir(world);
      spawnSync("mkfifo", [join(dir, `${SESSION}.jsonl`)]);
      const result = spawnSync(
        process.execPath,
        [join(repoRoot, "payload", "core", "bin", "agency.mjs"), "cost"],
        {
          env: { ...process.env, ...world.env },
          cwd: world.root,
          encoding: "utf8",
          timeout: 5000,
        },
      );
      assert.notEqual(result.error?.code, "ETIMEDOUT");
      assert.equal(result.status, 1);
    },
  );
});

describe("the command", () => {
  test("agency.mjs cost without a session id says it is not available", () => {
    const env = { ...process.env };
    delete env.CLAUDE_CODE_SESSION_ID;
    const result = spawnSync(
      process.execPath,
      [join(repoRoot, "payload", "core", "bin", "agency.mjs"), "cost"],
      { env, cwd: world.root, encoding: "utf8", timeout: 5000 },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Antigravity keeps no usage record/);
  });

  test("the table has the four columns and a total line", () => {
    writeMain(world, [turn("m1", [100, 200, 3000, 4000])]);
    const lines = runCost(world).out.split("\n");
    assert.equal(
      lines[0],
      `Cost of this chat (session ${SESSION.slice(0, 8)})`,
    );
    assert.match(
      lines[1],
      /^Who\s+\| Model\s+\| Tokens \(in\/cache-w\/cache-r\/out\)\s+\| API cost$/,
    );
    assert.match(
      lines[2],
      /^lead\s+\| claude-opus-5-5\s+\| 100\/4\.0k\/3\.0k\/200\s+\| \$0\.03$/,
    );
    assert.match(
      lines[3],
      /^Total\s+\|\s+\| 100\/4\.0k\/3\.0k\/200\s+\| \$0\.03$/,
    );
    assert.equal(lines[4], "0 subagents");
  });
});

describe("a very large transcript", () => {
  test("120 MB is summed in under 10 seconds", () => {
    const usageLine = `${JSON.stringify(turn("big1", [1, 1]))}\n`;
    const filler = `${JSON.stringify({ type: "api-request", body: "y".repeat(1000) })}\n`;
    const path = writeMain(world, [turn("m1", [5, 5])]);
    const chunk = Buffer.from(filler.repeat(1000));
    const fd = openSync(path, "a");
    for (
      let written = 0;
      written < 120 * 1024 * 1024;
      written += chunk.length
    ) {
      writeSync(fd, chunk);
    }
    writeSync(fd, usageLine);
    closeSync(fd);
    const started = Date.now();
    const { data } = runJson(world);
    assert.ok(Date.now() - started < 10000);
    assert.equal(data.rows[0].lines[0].tokens.input, 6);
  });
});
