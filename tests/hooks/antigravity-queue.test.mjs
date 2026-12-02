import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeHookWorld, parseOut } from "../helpers/hooks-fixture.mjs";

const w = makeHookWorld();
after(() => w.cleanup());

function queued(session = "conv-a1") {
  try {
    return readdirSync(w.hooksDir).filter((name) =>
      name.startsWith(`${session}~`),
    );
  } catch {
    return [];
  }
}

function messages(out) {
  return parseOut(out).injectSteps.map(
    (step) => step.systemMessage.systemMessage,
  );
}

test("pre-tool and post-tool warnings are queued, never printed", () => {
  assert.equal(
    w.run(
      "antigravity",
      "pre-tool",
      w.fixture("antigravity", "pre-tool-write-file"),
    ),
    w.silent("antigravity", "pre-tool"),
  );
  assert.equal(queued().length, 1);
  assert.equal(
    w.run(
      "antigravity",
      "post-tool",
      w.fixture("antigravity", "post-tool-write-file"),
    ),
    w.silent("antigravity", "post-tool"),
  );
  assert.equal(queued().length, 2);
});

test("a repeated warning is queued once", () => {
  w.run(
    "antigravity",
    "pre-tool",
    w.fixture("antigravity", "pre-tool-write-file"),
  );
  assert.equal(queued().length, 2);
});

test("another session does not drain this queue", () => {
  const other = w.fixture("antigravity", "post-invocation", {
    conversationId: "conv-other",
  });
  assert.equal(
    w.run("antigravity", "post-tool", other),
    w.silent("antigravity", "post-tool"),
  );
  assert.equal(queued().length, 2);
});

test("PostInvocation drains everything as one systemMessage, then is silent", () => {
  const out = w.run(
    "antigravity",
    "post-tool",
    w.fixture("antigravity", "post-invocation"),
  );
  const [joined] = messages(out);
  assert.match(joined, /Plan-first reminder/);
  assert.match(joined, /Comment gate:/);
  assert.equal(queued().length, 0);
  assert.equal(
    w.run(
      "antigravity",
      "post-tool",
      w.fixture("antigravity", "post-invocation"),
    ),
    w.silent("antigravity", "post-tool"),
  );
});

test("when PostInvocation never fires the next PreInvocation drains", () => {
  w.run(
    "antigravity",
    "pre-tool",
    w.fixture("antigravity", "pre-tool-write-file"),
  );
  assert.equal(queued().length, 1);
  const out = w.run(
    "antigravity",
    "prompt",
    w.fixture("antigravity", "pre-invocation"),
  );
  assert.match(messages(out)[0], /Plan-first reminder/);
  assert.equal(queued().length, 0);
});

test("later invocations of a turn drain too", () => {
  w.run(
    "antigravity",
    "pre-tool",
    w.fixture("antigravity", "pre-tool-write-file"),
  );
  const out = w.run(
    "antigravity",
    "prompt",
    w.fixture("antigravity", "pre-invocation-later"),
  );
  assert.match(messages(out)[0], /Plan-first reminder/);
});

test("a guard deny is returned, not queued", () => {
  const out = parseOut(
    w.run(
      "antigravity",
      "pre-tool",
      w.fixture("antigravity", "pre-tool-run-command"),
    ),
  );
  assert.equal(out.decision, "deny");
  assert.match(out.reason, /force push/);
  assert.equal(queued().length, 0);
});

test("queue files older than 24 hours are removed on the next write", () => {
  mkdirSync(w.hooksDir, { recursive: true });
  const stale = join(w.hooksDir, "old-session~1-1-1.warn");
  writeFileSync(stale, "old");
  const old = new Date(Date.now() - 25 * 3_600_000);
  utimesSync(stale, old, old);
  w.run(
    "antigravity",
    "pre-tool",
    w.fixture("antigravity", "pre-tool-write-file"),
  );
  assert.deepEqual(queued("old-session"), []);
});

test("write_file from a relative path resolves against the event cwd", () => {
  const out = w.run(
    "antigravity",
    "pre-tool",
    w.fixture("antigravity", "pre-tool-write-file", {
      toolCall: {
        name: "write_file",
        args: { TargetFile: ".agents/core/lib/x.mjs", CodeContent: "x" },
      },
    }),
  );
  assert.equal(parseOut(out).decision, "deny");
});
