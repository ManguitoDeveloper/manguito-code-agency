import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_STATES,
  departure,
  keepStates,
  mergeStates,
  unwound,
} from "../../payload/core/lib/hooks/folder-fork.mjs";

const FAILED = { before: "||", status: "failed", after: ";", nested: false };

const DEPARTURES = [
  ["an exit", { tokens: ["exit"] }, "exit"],
  ["an exit with a status", { tokens: ["exit", "1"] }, "exit"],
  ["a command exit", { tokens: ["command", "exit"] }, "exit"],
  ["an exec exit", { tokens: ["exec", "exit"] }, "exit"],
  ["a builtin exit", { tokens: ["builtin", "exit"] }, "exit"],
  ["an env exit", { tokens: ["env", "exit"] }, "stay"],
  ["a sudo exit", { tokens: ["sudo", "exit"] }, "stay"],
  ["an exit that ends a pipe", { tokens: ["exit"], after: "|" }, "stay"],
  [
    "an exit that ends a piped stderr",
    { tokens: ["exit"], after: "|&" },
    "stay",
  ],
  ["a backgrounded exit", { tokens: ["exit"], after: "&" }, "stay"],
  ["an exit that opens a group", { tokens: ["exit"], nested: true }, "stay"],
  ["an exit after an and", { tokens: ["exit"], before: "&&" }, "stay"],
  ["an exit after a cd that moved", { tokens: ["exit"], status: "ok" }, "stay"],
  ["a top-level return", { tokens: ["return"] }, "stay"],
  [
    "a return in a function",
    { tokens: ["return"], inFunction: true },
    "return",
  ],
  [
    "a return with a status",
    { tokens: ["return", "1"], inFunction: true },
    "return",
  ],
  ["an exit word that is a path", { tokens: ["/bin/exit"] }, "stay"],
];

describe("departure", () => {
  for (const [name, change, expected] of DEPARTURES) {
    test(`${name} is ${expected}`, () => {
      assert.equal(departure({ ...FAILED, ...change }), expected);
    });
  }
});

describe("keepStates", () => {
  const folder = (cwd, phantom) => ({ cwd, phantom, stack: [] });

  test("keeps real states ahead of the cap", () => {
    const phantoms = Array.from({ length: MAX_STATES }, (_, n) =>
      folder(`p${n}`, true),
    );
    const real = folder("real", false);
    const kept = keepStates([...phantoms, real]);
    assert.equal(kept.length, MAX_STATES);
    assert.equal(kept[0], real);
  });

  test("keeps shielded phantoms before the rest", () => {
    const phantoms = Array.from({ length: MAX_STATES }, (_, n) =>
      folder(`p${n}`, true),
    );
    const shielded = folder("shielded", true);
    const kept = keepStates([...phantoms, shielded], [shielded]);
    assert.ok(kept.includes(shielded));
  });
});

describe("mergeStates", () => {
  test("a real state wins over a phantom one with the same key", () => {
    const keyOf = (state) => state.cwd;
    const merged = mergeStates(
      [{ cwd: "a", phantom: true }],
      [{ cwd: "a", phantom: false }],
      keyOf,
    );
    assert.deepEqual(merged, [{ cwd: "a", phantom: false }]);
  });
});

describe("unwound", () => {
  test("a closing paren returns a held state to its opening folder", () => {
    const held = { cwd: "/ws/nosuch", stack: ["/ws"], old: "/ws" };
    assert.deepEqual(unwound(held, 0, 1), {
      cwd: "/ws",
      stack: [],
      old: null,
    });
  });

  test("a segment without parens leaves the state alone", () => {
    const held = { cwd: "/ws/a", stack: [], old: null };
    assert.equal(unwound(held, 0, 0), held);
  });
});
