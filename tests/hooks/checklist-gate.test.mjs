import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { staleChecklists } from "../../payload/core/lib/hooks/gates/checklist.mjs";
import { makeHookWorld, parseOut } from "../helpers/hooks-fixture.mjs";

const worlds = [];
const DAY_MS = 86_400_000;
const OPEN = "| 1 | Build | lead | running |";
const DONE = "| 1 | Build | lead | done (tests pass) |";
const HEADER = "| # | Step | Owner | Status |\n| --- | --- | --- | --- |\n";

function setAge(path, ageMs) {
  const then = new Date(Date.now() - ageMs);
  utimesSync(path, then, then);
}

function world({
  kit,
  rows = [OPEN],
  text = null,
  checklistAge = 60_000,
  fileAge = 1000,
}) {
  const made = makeHookWorld({ kit });
  worlds.push(made);
  const repo = join(made.workspace, "alpha");
  rmSync(join(repo, ".git"), { recursive: true });
  execFileSync("git", ["init", "-q", repo]);
  appendFileSync(join(repo, ".git", "info", "exclude"), "ignored.txt\n");
  const topicDir = join(made.workspace, ".agents/state/human-plan/feature-x");
  mkdirSync(topicDir, { recursive: true });
  made.checklist = join(topicDir, "CHECKLIST.md");
  writeFileSync(made.checklist, text ?? `${HEADER}${rows.join("\n")}\n`);
  setAge(made.checklist, checklistAge);
  made.changed = join(repo, "src", "a.js");
  writeFileSync(made.changed, "x");
  setAge(made.changed, fileAge);
  return made;
}

after(() => worlds.forEach((made) => made.cleanup()));

function stop(w, extra) {
  return w.run("claude", "stop", w.fixture("claude", "stop", extra));
}

function prompt(w, extra) {
  return w.run("claude", "prompt", w.fixture("claude", "prompt", extra));
}

test("a stale checklist blocks the stop once with the topic and path", () => {
  const w = world({});
  const held = parseOut(stop(w));
  assert.equal(held.decision, "block");
  assert.match(held.reason, /feature-x/);
  assert.match(held.reason, /human-plan\/feature-x\/CHECKLIST\.md/);
  assert.match(held.reason, /Updated line/);
  assert.equal(stop(w, { stop_hook_active: true }), "");
});

test("every stale topic is named", () => {
  const w = world({});
  const second = join(w.workspace, ".agents/state/human-plan/feature-y");
  mkdirSync(second);
  writeFileSync(join(second, "CHECKLIST.md"), `${HEADER}${OPEN}\n`);
  setAge(join(second, "CHECKLIST.md"), 60_000);
  const held = parseOut(stop(w));
  assert.match(held.reason, /feature-x/);
  assert.match(held.reason, /feature-y/);
});

function table(header, rows) {
  const cells = header.split("|").length - 2;
  const rule = `|${" --- |".repeat(cells)}`;
  return `${header}\n${rule}\n${rows.join("\n")}\n`;
}

const MIXED = [
  ...Array.from(
    { length: 13 },
    (_, i) => `| ${i + 1} | Step | lead | done (proof) |`,
  ),
  ...Array.from(
    { length: 9 },
    (_, i) => `| ${i + 14} | Step | lead | waiting (on phase 1 test) |`,
  ),
];
const BOARD =
  "| # | Decision | Default |\n| --- | --- | --- |\n| 1 | Pick | none |\n";

const quietCases = [
  ["done plus waiting rows", { rows: MIXED }],
  ["waiting only", { rows: ["| 1 | Build | lead | waiting (on review) |"] }],
  ["an emoji done", { rows: ["| 1 | Build | lead | \u2705 done |"] }],
  ["skipped", { rows: ["| 1 | Build | lead | skipped |"] }],
  ["cancelled", { rows: ["| 1 | Build | lead | cancelled (dropped scope) |"] }],
  ["n/a", { rows: ["| 1 | Build | lead | n/a |"] }],
  [
    "a second numbered table has no status column",
    { text: `${HEADER}${DONE}\n\n${BOARD}` },
  ],
  [
    "the status column is not last and closed",
    { text: table("| # | Status | Step |", ["| 1 | done | Build |"]) },
  ],
  [
    "an escaped pipe stays inside its cell",
    { text: `${HEADER}| 1 | Build a\\|b | lead | done |\n` },
  ],

  ["all rows done", { rows: [DONE] }],
  ["checklist newer than every change", { checklistAge: 100, fileAge: 5000 }],
  ["checklist outside the recency window", { checklistAge: 11 * DAY_MS }],
  [
    "gate switched off in kit.json",
    { kit: { gates: { checklist: { enabled: false } } } },
  ],
];

for (const [name, options] of quietCases) {
  test(`no block when ${name}`, () => {
    const w = world(options);
    assert.equal(stop(w), "");
    assert.equal(prompt(w), "");
  });
}

const openCases = [
  [
    "an emoji running",
    { rows: ["| 1 | Build | lead | \uD83D\uDD04 running |"] },
  ],
  ["failed", { rows: ["| 1 | Build | lead | failed (tests) |"] }],
  ["todo", { rows: ["| 1 | Build | lead | todo |"] }],
  ["an unknown status", { rows: ["| 1 | Build | lead | blocked |"] }],
  ["an empty status", { rows: ["| 1 | Build | lead |  |"] }],
  ["one open row among done and waiting", { rows: [...MIXED, OPEN] }],
  [
    "the status column is not last",
    { text: table("| # | Status | Step |", ["| 1 | running | Build |"]) },
  ],
  [
    "an escaped pipe before the status cell",
    { text: `${HEADER}| 1 | Build a\\|b | lead | running |\n` },
  ],
  [
    "an open table after a closed one",
    { text: `${HEADER}${DONE}\n\n${HEADER}${OPEN}\n` },
  ],
];

for (const [name, options] of openCases) {
  test(`blocks when ${name}`, () => {
    assert.equal(parseOut(stop(world(options))).decision, "block");
  });
}

function commit(repo) {
  const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  execFileSync("git", ["-C", repo, "add", "-A"]);
  execFileSync("git", ["-C", repo, ...identity, "commit", "-q", "-m", "init"]);
}

const fileCases = [
  [
    "a renamed file",
    (w, repo) => {
      commit(repo);
      execFileSync("git", ["-C", repo, "mv", "src/a.js", "src/b.js"]);
      setAge(join(repo, "src", "b.js"), 1000);
    },
    true,
  ],
  [
    "a deleted file in a folder newer than the checklist",
    (w, repo) => {
      commit(repo);
      rmSync(join(repo, "src", "a.js"));
    },
    true,
  ],
  [
    "a deleted file in a folder older than the checklist",
    (w, repo) => {
      commit(repo);
      rmSync(join(repo, "src", "a.js"));
      setAge(join(repo, "src"), 5 * DAY_MS);
      setAge(w.checklist, 60_000);
    },
    false,
  ],
  [
    "an untracked file inside an untracked folder",
    (w, repo) => {
      mkdirSync(join(repo, "new", "deep"), { recursive: true });
      const file = join(repo, "new", "deep", "c.js");
      writeFileSync(file, "x");
      setAge(file, 1000);
    },
    true,
  ],
];

for (const [name, mutate, blocks] of fileCases) {
  test(`${blocks ? "blocks" : "stays quiet"} for ${name}`, () => {
    const w = world({ checklistAge: 60_000, fileAge: 5 * DAY_MS });
    mutate(w, join(w.workspace, "alpha"));
    const held = parseOut(stop(w));
    assert.equal(held?.decision ?? "pass", blocks ? "block" : "pass");
  });
}

const turnCases = [
  ["older than the turn start", 5000, 1000, false],
  ["newer than the turn start", 1000, 5000, true],
];

for (const [name, fileAge, turnAge, blocks] of turnCases) {
  test(`a change ${name} ${blocks ? "blocks" : "does not block"} the stop`, () => {
    const w = world({ checklistAge: 60_000, fileAge });
    const stamp = new Date(Date.now() - turnAge).toISOString();
    writeFileSync(
      w.transcript,
      `${JSON.stringify({ type: "user", message: { role: "user", content: "go" }, timestamp: stamp })}\n`,
    );
    assert.equal(
      parseOut(stop(w))?.decision ?? "pass",
      blocks ? "block" : "pass",
    );
  });
}

const unreadableStamps = [
  ["an unparseable timestamp", { timestamp: "not a date" }],
  ["a missing timestamp", {}],
];

for (const [name, stamp] of unreadableStamps) {
  test(`${name} on the last human entry falls back to the checklist age`, () => {
    const w = world({ checklistAge: 60_000, fileAge: 5000 });
    const entry = {
      type: "user",
      message: { role: "user", content: "go" },
      ...stamp,
    };
    writeFileSync(w.transcript, `${JSON.stringify(entry)}\n`);
    assert.equal(parseOut(stop(w)).decision, "block");
  });
}

test("a readable timestamp newer than the change keeps the stop quiet", () => {
  const w = world({ checklistAge: 60_000, fileAge: 5000 });
  const stamp = new Date(Date.now() - 1000).toISOString();
  writeFileSync(
    w.transcript,
    `${JSON.stringify({ type: "user", message: { role: "user", content: "go" }, timestamp: stamp })}\n`,
  );
  assert.equal(stop(w), "");
});

function severalTopics(changeAge) {
  const w = world({ checklistAge: 60_000, fileAge: changeAge });
  const newer = join(w.workspace, ".agents/state/human-plan/feature-y");
  mkdirSync(newer);
  writeFileSync(join(newer, "CHECKLIST.md"), `${HEADER}${OPEN}\n`);
  setAge(join(newer, "CHECKLIST.md"), 20_000);
  const ctx = {
    config: {},
    workspace: w.workspace,
    repoDirs: () => [join(w.workspace, "alpha")],
  };
  return staleChecklists(ctx).map((topic) => topic.name);
}

test("a change newer than every topic marks all of them stale", () => {
  assert.deepEqual(severalTopics(1000).sort(), ["feature-x", "feature-y"]);
});

test("a change between two topics marks only the older one stale", () => {
  assert.deepEqual(severalTopics(40_000), ["feature-x"]);
});

test("a change older than every topic marks none stale", () => {
  assert.deepEqual(severalTopics(5000_000), []);
});

test("the block message ends with the opt-out line", () => {
  const lines = parseOut(stop(world({}))).reason.split("\n");
  assert.match(
    lines.at(-1),
    /gates\.checklist\.enabled.*AGENCY_SKIP_CHECKLIST=1/,
  );
});

test("an expired deadline fails open and a normal one finds the topic", () => {
  const w = world({});
  const ctx = {
    config: {},
    workspace: w.workspace,
    repoDirs: () => [join(w.workspace, "alpha")],
  };
  assert.deepEqual(staleChecklists(ctx, { deadlineMs: -1 }), []);
  assert.equal(staleChecklists(ctx).length, 1);
});

test("a human-plan folder outside the workspace is a no-op", () => {
  const outside = `${basename(tmpdir())}-mca-out-${process.pid}`;
  const w = world({
    kit: { gates: { checklist: { humanPlanDir: `../${outside}` } } },
  });
  const dir = join(w.workspace, "..", outside, "feature-z");
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, "CHECKLIST.md"), `${HEADER}${OPEN}\n`);
    setAge(join(dir, "CHECKLIST.md"), 60_000);
    assert.equal(stop(w), "");
  } finally {
    rmSync(join(w.workspace, "..", outside), { recursive: true, force: true });
  }
});

test("a narrower window from kit.json applies", () => {
  const w = world({
    kit: { gates: { checklist: { windowDays: 1 } } },
    checklistAge: 2 * DAY_MS,
  });
  assert.equal(stop(w), "");
});

test("the skip variable and subagents are never blocked", () => {
  const w = world({});
  assert.equal(
    w.run("claude", "stop", w.fixture("claude", "stop"), {
      AGENCY_SKIP_CHECKLIST: "1",
    }),
    "",
  );
  assert.equal(stop(w, { agent_id: "sub-1" }), "");
});

test("files the repo ignores do not make a checklist stale", () => {
  const w = world({ checklistAge: 100, fileAge: 5000 });
  writeFileSync(join(w.workspace, "alpha", "ignored.txt"), "x");
  assert.equal(stop(w), "");
});

test("no human-plan folder is a no-op", () => {
  const w = world({});
  rmSync(join(w.workspace, ".agents/state/human-plan"), { recursive: true });
  assert.equal(stop(w), "");
  assert.equal(prompt(w), "");
});

test("a workspace without git repos fails open", () => {
  const w = world({});
  rmSync(join(w.workspace, "alpha"), { recursive: true });
  assert.equal(stop(w), "");
});

test("an unreadable checklist fails open", () => {
  const w = world({});
  rmSync(w.checklist);
  mkdirSync(w.checklist);
  assert.equal(stop(w), "");
});

test("the prompt adds one context line about the stale topic", () => {
  const w = world({});
  const out = parseOut(prompt(w));
  assert.equal(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(out.hookSpecificOutput.additionalContext, /feature-x/);
  assert.equal(out.decision, undefined);
});

test("antigravity never blocks the stop and queues the message for the next invocation", () => {
  const w = world({});
  const out = parseOut(
    w.run("antigravity", "stop", w.fixture("antigravity", "stop")),
  );
  assert.deepEqual(out, { decision: "allow" });
  const next = parseOut(
    w.run("antigravity", "prompt", w.fixture("antigravity", "pre-invocation")),
  );
  assert.match(
    next.injectSteps[0].systemMessage.systemMessage,
    /Checklist out of date/,
  );
});
