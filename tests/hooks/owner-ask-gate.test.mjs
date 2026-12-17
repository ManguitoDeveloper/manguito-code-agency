import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { askedWorld, SESSION } from "../helpers/asked-world.mjs";
import { posixOnly } from "../helpers/platform.mjs";

const worlds = [];
function world(kit) {
  const made = askedWorld(kit);
  worlds.push(made);
  return made;
}
after(() => worlds.forEach((made) => made.cleanup()));

const askedDir = (w) => join(w.hooksDir, "asked");
const records = (w) =>
  existsSync(askedDir(w))
    ? readdirSync(askedDir(w)).filter((name) => name.endsWith(".json"))
    : [];
const recorded = (w) =>
  JSON.parse(readFileSync(join(askedDir(w), records(w)[0]), "utf8"));

for (const harness of ["claude", "antigravity"]) {
  test(`${harness}: a prompt with an ask writes the record and passes`, () => {
    const w = world();
    assert.deepEqual(JSON.parse(w.say("ship it", { harness }) || "{}"), {});
    const body = recorded(w);
    assert.deepEqual(body.intents, ["ship"]);
    assert.deepEqual(body.matched, { ship: "ship it" });
    assert.equal(body.workspace, w.workspace);
    assert.equal(records(w).length, 1);
  });

  test(`${harness}: the next prompt without an ask removes it`, () => {
    const w = world();
    w.say("ship it", { harness });
    assert.deepEqual(
      JSON.parse(w.say("what is left?", { harness }) || "{}"),
      {},
    );
    assert.deepEqual(records(w), []);
  });
}

test("a Claude subagent prompt leaves the record alone", () => {
  const w = world();
  w.say("ship it");
  w.run(
    "claude",
    "prompt",
    w.fixture("claude", "prompt", {
      prompt: "continue",
      session_id: SESSION,
      agent_id: "agent-1",
    }),
  );
  assert.equal(records(w).length, 1);
});

test("a later Antigravity invocation of the same turn keeps the record", () => {
  const w = world();
  w.say("ship it", { harness: "antigravity" });
  w.run(
    "antigravity",
    "prompt",
    w.fixture("antigravity", "pre-invocation-later", {
      lastUserInput: "continue",
    }),
  );
  assert.equal(records(w).length, 1);
});

test("a system notice does not clear the record", () => {
  const w = world();
  w.say("ship it");
  w.say("<task-notification>done</task-notification>");
  assert.equal(records(w).length, 1);
});

test("an empty prompt does not clear the record", () => {
  const w = world();
  w.say("ship it");
  w.say("");
  assert.equal(records(w).length, 1);
});

test("the skip variable writes nothing", () => {
  const w = world();
  w.say("ship it", { env: { AGENCY_SKIP_OWNER_ASK: "1" } });
  assert.deepEqual(records(w), []);
});

test("the gate switched off writes nothing", () => {
  const w = world({ gates: { ownerAsk: { enabled: false } } });
  w.say("ship it");
  assert.deepEqual(records(w), []);
});

test("a folder that is not private is not written", posixOnly("modes"), () => {
  const w = world();
  mkdirSync(askedDir(w), { recursive: true });
  spawnSync("chmod", ["755", askedDir(w)]);
  assert.equal(w.say("ship it"), "");
  assert.deepEqual(records(w), []);
});

test("the folder is created private", posixOnly("modes"), () => {
  const w = world();
  w.say("ship it");
  assert.equal(statSync(askedDir(w)).mode & 0o777, 0o700);
});

test("a 1 MB prompt is classified from its first 4,000 characters", () => {
  const w = world();
  w.say(`${"x ".repeat(500_000)}ship it`);
  assert.deepEqual(records(w), []);
  w.say(`ship it.${" ".repeat(500_000)}x`);
  assert.equal(records(w).length, 1);
});

test("an owner phrase from kit.json is recorded", () => {
  const w = world({ rules: { git: { askPhrases: { draft: ["borrador"] } } } });
  w.say("borrador");
  assert.deepEqual(recorded(w).intents, ["draft"]);
});
