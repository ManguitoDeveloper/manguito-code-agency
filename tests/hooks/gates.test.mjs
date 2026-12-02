import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { memory } from "../../payload/core/lib/hooks/gates/memory.mjs";
import {
  makeHookWorld,
  parseOut,
  writeSealedLock,
} from "../helpers/hooks-fixture.mjs";
import { shellWords } from "../helpers/platform.mjs";

const worlds = [];
function world(options) {
  const made = makeHookWorld(options);
  worlds.push(made);
  return made;
}
after(() => worlds.forEach((made) => made.cleanup()));

const noPlan = { enabled: false };

function context(out) {
  return parseOut(out)?.hookSpecificOutput.additionalContext;
}

test("plan: warns on source with no plan, silent once a plan names the file", () => {
  const w = world();
  const stdin = w.fixture("claude", "pre-tool-write");
  assert.match(
    context(w.run("claude", "pre-tool", stdin)),
    /Plan-first reminder.*alpha\/src\/feature\.mjs/,
  );
  mkdirSync(join(w.workspace, ".agents/state/plans"), { recursive: true });
  const plan = join(w.workspace, ".agents/state/plans/p.md");
  writeFileSync(plan, "touches src/feature.mjs\n");
  const old = new Date(Date.now() - 30 * 86_400_000);
  utimesSync(plan, old, old);
  assert.equal(w.run("claude", "pre-tool", stdin), "");
});

test("plan: a recent plan covers any file, an old unrelated one does not", () => {
  const w = world();
  const stdin = w.fixture("claude", "pre-tool-write");
  const plans = join(w.workspace, ".agents/state/plans");
  mkdirSync(plans, { recursive: true });
  writeFileSync(join(plans, "p.md"), "unrelated\n");
  assert.equal(w.run("claude", "pre-tool", stdin), "");
  const old = new Date(Date.now() - 30 * 86_400_000);
  utimesSync(join(plans, "p.md"), old, old);
  assert.notEqual(w.run("claude", "pre-tool", stdin), "");
});

test("plan: non-source paths and the window option", () => {
  const w = world({ kit: { gates: { plan: { windowDays: 1 } } } });
  const other = w.fixture("claude", "pre-tool-write", {
    tool_input: { file_path: `${w.workspace}/alpha/docs/a.md`, content: "x" },
  });
  assert.equal(w.run("claude", "pre-tool", other), "");
  const plans = join(w.workspace, ".agents/state/plans");
  mkdirSync(plans, { recursive: true });
  writeFileSync(join(plans, "p.md"), "x\n");
  const old = new Date(Date.now() - 3 * 86_400_000);
  utimesSync(join(plans, "p.md"), old, old);
  assert.notEqual(
    w.run("claude", "pre-tool", w.fixture("claude", "pre-tool-write")),
    "",
  );
});

test("comments: a claude write with a comment and a cast warns", () => {
  const w = world();
  const message = context(
    w.run(
      "claude",
      "post-tool",
      w.fixture("claude", "post-tool-write-comment"),
    ),
  );
  assert.match(
    message,
    /alpha\/src\/feature\.mjs added 1 comment line\(s\) and 1 cast\(s\)/,
  );
  assert.match(message, /\[comment\]/);
  assert.match(message, /\[cast\]/);
});

test("comments: a clean multi-edit is silent and out-of-scope files are ignored", () => {
  const w = world();
  assert.equal(
    w.run(
      "claude",
      "post-tool",
      w.fixture("claude", "post-tool-multiedit-clean"),
    ),
    "",
  );
  const markdown = w.fixture("claude", "post-tool-write-comment", {
    tool_input: {
      file_path: `${w.workspace}/alpha/README.md`,
      content: "# x as any",
    },
  });
  assert.equal(w.run("claude", "post-tool", markdown), "");
  const vendored = w.fixture("claude", "post-tool-write-comment", {
    tool_input: {
      file_path: `${w.workspace}/alpha/node_modules/x/a.js`,
      content: "x as any;",
    },
  });
  assert.equal(w.run("claude", "post-tool", vendored), "");
});

test("comments: include and exclude globs are kit options", () => {
  const w = world({
    kit: { gates: { comments: { exclude: ["alpha/src/**"] } } },
  });
  assert.equal(
    w.run(
      "claude",
      "post-tool",
      w.fixture("claude", "post-tool-write-comment"),
    ),
    "",
  );
});

test("placement: warns on a new file outside the allowed folder, silent otherwise", () => {
  const kinds = [{ match: "*/**/*.test.mjs", allowedIn: ["*/tests/**"] }];
  const w = world({ kit: { gates: { plan: noPlan, placement: { kinds } } } });
  const stray = w.fixture("claude", "pre-tool-write", {
    tool_input: {
      file_path: `${w.workspace}/alpha/src/a.test.mjs`,
      content: "x",
    },
  });
  assert.match(
    context(w.run("claude", "pre-tool", stray)),
    /Placement: new file alpha\/src\/a\.test\.mjs/,
  );
  const fine = w.fixture("claude", "pre-tool-write", {
    tool_input: {
      file_path: `${w.workspace}/alpha/tests/a.test.mjs`,
      content: "x",
    },
  });
  assert.equal(w.run("claude", "pre-tool", fine), "");
  writeFileSync(join(w.workspace, "alpha/src/a.test.mjs"), "x");
  assert.equal(w.run("claude", "pre-tool", stray), "");
});

test("placement: silent with the default empty kinds and when switched off", () => {
  const w = world({ kit: { gates: { plan: noPlan } } });
  const stray = w.fixture("claude", "pre-tool-write", {
    tool_input: {
      file_path: `${w.workspace}/alpha/src/a.test.mjs`,
      content: "x",
    },
  });
  assert.equal(w.run("claude", "pre-tool", stray), "");
  const kinds = [{ match: "*/**/*.test.mjs", allowedIn: ["*/tests/**"] }];
  const off = world({
    kit: { gates: { plan: noPlan, placement: { kinds, enabled: false } } },
  });
  assert.equal(
    off.run("claude", "pre-tool", stray.replaceAll(w.workspace, off.workspace)),
    "",
  );
  const skipped = world({
    kit: { gates: { plan: noPlan, placement: { kinds } } },
  });
  assert.equal(
    skipped.run(
      "claude",
      "pre-tool",
      stray.replaceAll(w.workspace, skipped.workspace),
      {
        AGENCY_SKIP_PLACEMENT: "1",
      },
    ),
    "",
  );
});

test("env skips and kit switches silence plan and comments", () => {
  const w = world();
  assert.equal(
    w.run("claude", "pre-tool", w.fixture("claude", "pre-tool-write"), {
      AGENCY_SKIP_PLAN: "1",
    }),
    "",
  );
  assert.equal(
    w.run(
      "claude",
      "post-tool",
      w.fixture("claude", "post-tool-write-comment"),
      { AGENCY_SKIP_COMMENTS: "1" },
    ),
    "",
  );
  const off = world({
    kit: { gates: { plan: { enabled: false }, comments: { enabled: false } } },
  });
  assert.equal(
    off.run("claude", "pre-tool", off.fixture("claude", "pre-tool-write")),
    "",
  );
  assert.equal(
    off.run(
      "claude",
      "post-tool",
      off.fixture("claude", "post-tool-write-comment"),
    ),
    "",
  );
});

test("memory: claude session start is silent, antigravity gets the memory index", () => {
  const w = world();
  mkdirSync(join(w.workspace, ".agents/memory"), { recursive: true });
  writeFileSync(
    join(w.workspace, ".agents/memory/MEMORY.md"),
    "- prefer pnpm\n",
  );
  assert.equal(
    w.run("claude", "session-start", w.fixture("claude", "session-start")),
    "",
  );
  const out = parseOut(
    w.run(
      "antigravity",
      "session-start",
      w.fixture("antigravity", "session-start"),
    ),
  );
  assert.match(
    out.injectSteps[0].systemMessage.systemMessage,
    /Workspace memory index:\n- prefer pnpm/,
  );
});

test("memory: memory rule disabled keeps the index out", () => {
  const w = world({ kit: { rules: { memory: { enabled: false } } } });
  mkdirSync(join(w.workspace, ".agents/memory"), { recursive: true });
  writeFileSync(
    join(w.workspace, ".agents/memory/MEMORY.md"),
    "- prefer pnpm\n",
  );
  assert.equal(
    w.run(
      "antigravity",
      "session-start",
      w.fixture("antigravity", "session-start"),
    ),
    w.silent("antigravity", "session-start"),
  );
});

function installEngineVersion(w, id) {
  mkdirSync(join(w.engine, "versions", id), { recursive: true });
  symlinkSync(join("versions", id), join(w.engine, "current"));
}

test("memory: one line when the lock's engine version differs from current", () => {
  const w = world();
  installEngineVersion(w, "0.2.0");
  writeSealedLock(w, { schema: 1, engineVersion: "0.1.0" });
  const message = context(
    w.run("claude", "session-start", w.fixture("claude", "session-start")),
  );
  assert.equal(
    message,
    "Engine 0.2.0 is installed but this workspace was synced with 0.1.0: run `mca upgrade`.",
  );
  writeSealedLock(w, { schema: 1, engineVersion: "0.2.0" });
  assert.equal(
    w.run("claude", "session-start", w.fixture("claude", "session-start")),
    "",
  );
});

test("memory: an unsigned lock is treated as absent", () => {
  const w = world();
  installEngineVersion(w, "0.2.0");
  writeFileSync(
    join(w.workspace, ".agents/kit.lock.json"),
    JSON.stringify({ schema: 1, engineVersion: "0.1.0" }),
  );
  const out = w.run(
    "claude",
    "session-start",
    w.fixture("claude", "session-start"),
  );
  assert.doesNotMatch(out, /mca upgrade/);
  assert.match(out, /Hooks run guard-only here: .*not written by the kit/);
});

test("memory: a corrected turn nudges once, a normal turn and a continuation do not", () => {
  const w = world();
  const entry = (text) =>
    `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;
  writeFileSync(w.transcript, entry("No, that is not what I asked"));
  const nudged = parseOut(w.run("claude", "stop", w.fixture("claude", "stop")));
  assert.equal(nudged.decision, "block");
  assert.match(nudged.reason, /agency-memory/);
  assert.equal(nudged.systemMessage, undefined);
  assert.equal(
    w.run(
      "claude",
      "stop",
      w.fixture("claude", "stop", { stop_hook_active: true }),
    ),
    "",
  );
  writeFileSync(w.transcript, entry("please continue"));
  assert.equal(w.run("claude", "stop", w.fixture("claude", "stop")), "");
});

test("memory: the correction nudge stays a warning on antigravity", () => {
  const w = world();
  writeFileSync(
    w.transcript,
    `${JSON.stringify({ type: "user", message: { role: "user", content: "No, that is wrong" } })}\n`,
  );
  const base = {
    event: "stop",
    transcriptPath: w.transcript,
    continuation: false,
    subagent: false,
  };
  const ctx = { kit: {}, workspace: w.workspace, engineDirs: [] };
  assert.equal(memory.run({ ...base, harness: "claude" }, ctx).action, "block");
  assert.equal(
    memory.run({ ...base, harness: "antigravity" }, ctx).action,
    "warn",
  );
  assert.equal(
    memory.run({ ...base, harness: "claude", continuation: true }, ctx),
    null,
  );
});

async function waitForFile(path) {
  for (let i = 0; i < 100 && !existsSync(path); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

test("notify: off by default, fires a detached command on Blocked and on questions", async () => {
  const quiet = world();
  const marker = join(quiet.home, "ping.txt");
  assert.equal(
    quiet.run("claude", "stop", quiet.fixture("claude", "stop")),
    "",
  );
  assert.equal(existsSync(marker), false);

  const script = join(quiet.home, "ping.mjs");
  writeFileSync(
    script,
    'import { appendFileSync } from "node:fs";\nappendFileSync(process.argv[2], `${process.argv[3]}|${process.argv[4]}\\n`);\n',
  );
  const w = world({
    kit: {
      gates: {
        notify: {
          enabled: true,
          command: shellWords(process.execPath, script, marker),
          minSeconds: 9999,
        },
      },
    },
  });
  w.run(
    "claude",
    "stop",
    w.fixture("claude", "stop", { last_assistant_message: "Done: shipped" }),
  );
  assert.equal(await waitForFile(marker), null);
  w.run("claude", "stop", w.fixture("claude", "stop"));
  assert.match(await waitForFile(marker), /Blocked: waiting on a decision/);
  w.run("claude", "pre-tool", w.fixture("claude", "pre-tool-ask"));
  for (
    let i = 0;
    i < 100 && !readFileSync(marker, "utf8").includes("Question waiting");
    i += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.match(
    readFileSync(marker, "utf8"),
    /Question waiting: Pick a database/,
  );
});

test("silence: clean events on both harnesses print nothing", () => {
  const w = world();
  const clean = [
    ["claude", "pre-tool", "pre-tool-bash"],
    ["claude", "post-tool", "post-tool-multiedit-clean"],
    ["claude", "prompt", "prompt"],
    ["claude", "session-start", "session-start"],
    ["claude", "stop", "stop"],
    ["antigravity", "post-tool", "post-tool-multi-replace"],
    ["antigravity", "post-tool", "post-invocation"],
    ["antigravity", "prompt", "pre-invocation"],
    ["antigravity", "session-start", "session-start"],
    ["antigravity", "stop", "stop"],
  ];
  for (const [harness, event, name] of clean) {
    assert.equal(
      w.run(harness, event, w.fixture(harness, name)),
      w.silent(harness, event),
      `${harness} ${name}`,
    );
  }
});

test("fail open: garbage, unknown harness and no workspace are silent", () => {
  const w = world();
  assert.equal(w.run("claude", "pre-tool", "not json"), "");
  assert.equal(
    w.run("nobody", "pre-tool", w.fixture("claude", "pre-tool-bash")),
    "",
  );
  const outside = w.fixture("claude", "pre-tool-bash", { cwd: w.home });
  assert.equal(
    w.run("claude", "pre-tool", outside, { CLAUDE_PROJECT_DIR: "" }),
    "",
  );
});

test("a corrupt kit.json falls back to the defaults and the guard still denies", () => {
  const w = world();
  writeFileSync(join(w.workspace, ".agents/kit.json"), "{ nope");
  const out = parseOut(
    w.run(
      "claude",
      "pre-tool",
      w.fixture("claude", "pre-tool-bash", {
        tool_input: { command: "rm -rf /" },
      }),
    ),
  );
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
});
