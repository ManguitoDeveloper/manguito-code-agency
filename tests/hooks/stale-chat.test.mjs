import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { makeHookWorld, parseOut } from "../helpers/hooks-fixture.mjs";

const worlds = [];
function world(kit) {
  const made = makeHookWorld({ kit });
  worlds.push(made);
  return made;
}
after(() => worlds.forEach((made) => made.cleanup()));

const BIG = 700_000;

function prompt(w, extra) {
  return w.run("claude", "prompt", w.fixture("claude", "prompt", extra));
}

test("under the idle or size threshold the prompt passes", () => {
  const w = world();
  w.writeTranscript({ bytes: BIG, ageMinutes: 30 });
  assert.equal(prompt(w), "");
  w.writeTranscript({ bytes: 400_000, ageMinutes: 90 });
  assert.equal(prompt(w), "");
});

test("over both thresholds the prompt is held once with idle time and tokens", () => {
  const w = world();
  w.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  const held = parseOut(prompt(w));
  assert.equal(held.decision, "block");
  assert.match(held.reason, /idle for 90 minutes/);
  assert.match(held.reason, /about 175k tokens/);
  assert.match(held.reason, /\/compact/);
  assert.match(held.reason, /new chat/);
  assert.equal(prompt(w), "");
  assert.equal(prompt(w), "");
});

test("resending the same prompt passes even when the transcript moved", () => {
  const w = world();
  w.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  assert.notEqual(prompt(w), "");
  w.writeTranscript({ bytes: BIG, ageMinutes: 85 });
  assert.equal(prompt(w), "");
});

test("a new idle gap holds again", () => {
  const w = world();
  w.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  assert.notEqual(prompt(w), "");
  assert.equal(prompt(w), "");
  w.writeTranscript({ bytes: BIG, ageMinutes: 200 });
  assert.notEqual(prompt(w, { prompt: "a different request" }), "");
});

test("state is per session", () => {
  const w = world();
  w.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  assert.notEqual(prompt(w), "");
  assert.notEqual(prompt(w, { session_id: "sess-other" }), "");
});

test("a missing, unreadable or unset transcript fails open", () => {
  const w = world();
  assert.equal(prompt(w), "");
  mkdirSync(w.transcript);
  assert.equal(prompt(w), "");
  assert.equal(prompt(w, { transcript_path: "" }), "");
  assert.equal(prompt(w, { transcript_path: undefined }), "");
});

test("subagent prompts and system text are never held", () => {
  const w = world();
  w.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  assert.equal(prompt(w, { agent_id: "sub-1" }), "");
  assert.equal(
    prompt(w, { prompt: "<system-reminder>x</system-reminder>" }),
    "",
  );
  assert.notEqual(prompt(w), "");
});

test("thresholds come from kit.json and the gate can be switched off", () => {
  const tight = world({
    gates: { staleChat: { idleMinutes: 5, minTokens: 100 } },
  });
  tight.writeTranscript({ bytes: 4000, ageMinutes: 10 });
  assert.notEqual(prompt(tight), "");
  const off = world({ gates: { staleChat: { enabled: false } } });
  off.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  assert.equal(prompt(off), "");
  const skipped = world();
  skipped.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  const out = skipped.run(
    "claude",
    "prompt",
    skipped.fixture("claude", "prompt"),
    {
      AGENCY_SKIP_STALE_CHAT: "1",
    },
  );
  assert.equal(out, "");
});

test("antigravity blocks the first invocation through terminate, never later ones", () => {
  const w = world();
  w.writeTranscript({ bytes: BIG, ageMinutes: 90 });
  const later = w.fixture("antigravity", "pre-invocation-later");
  assert.equal(
    w.run("antigravity", "prompt", later),
    w.silent("antigravity", "prompt"),
  );
  const first = parseOut(
    w.run("antigravity", "prompt", w.fixture("antigravity", "pre-invocation")),
  );
  assert.equal(first.terminationBehavior, "terminate");
  assert.match(
    first.injectSteps[0].errorMessage.userMessage,
    /idle for 90 minutes/,
  );
  assert.equal(
    w.run("antigravity", "prompt", w.fixture("antigravity", "pre-invocation")),
    w.silent("antigravity", "prompt"),
  );
});
