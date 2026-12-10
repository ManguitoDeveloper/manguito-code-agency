import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { commandOperands } from "../../payload/core/lib/hooks/shell-flags.mjs";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
writeFileSync(join(ws, "alpha", ".git", "HEAD"), "ref: refs/heads/main\n");
const { shell, powershell, timed } = guardDriver(world);
const alpha = join(ws, "alpha");

function antigravity(command) {
  const stdin = world.fixture("antigravity", "pre-tool-run-command", {
    toolCall: {
      id: "call-1",
      name: "run_command",
      args: { CommandLine: command },
    },
  });
  const out = world.run("antigravity", "pre-tool", stdin);
  return JSON.parse(out).decision;
}

const payloads = [
  ["a home delete", "rm -rf ~"],
  ["a forced push to main", "git push -f origin main"],
  ["a kit write", `echo x > ${ws}/.agents/kit.json`],
];

const walked = [
  ["-lc", "bash -lc"],
  ["-ec", "bash -ec"],
  ["-ilc", "bash -ilc"],
  ["-c --", "bash -c --"],
  ["-c -x", "bash -c -x"],
  ["-c -o errexit", "bash -c -o errexit"],
  ["-c +e", "bash -c +e"],
  ["-O extglob -c", "bash -O extglob -c"],
  ["--rcfile x -c", "bash --rcfile x -c"],
  ["--norc --noprofile -c", "bash --norc --noprofile -c"],
  ["zsh --emulate sh -c", "zsh --emulate sh -c"],
  ["zsh --emulate ksh -c", "zsh --emulate ksh -c"],
  ["ksh -T 1 -c", "ksh -T 1 -c"],
  ["zsh -fc", "zsh -fc"],
  ["dash -c --", "dash -c --"],
  ["bash -T -c", "bash -T -c"],
  ["sh +T -c", "sh +T -c"],
  ["zsh -T -c", "zsh -T -c"],
  ["zsh -O -c", "zsh -O -c"],
  ["zsh +O -c", "zsh +O -c"],
  ["bash -oc errexit -c", "bash -oc errexit -c"],
  ["dash -oc errexit -c", "dash -oc errexit -c"],
  ["bash -xoc errexit -c", "bash -xoc errexit -c"],
  ["bash -Oc extglob -c", "bash -Oc extglob -c"],
  ["bash -e -T -c", "bash -e -T -c"],
  ["bash +c", "bash +c"],
  ["bash -oc errexit", "bash -oc errexit"],
  ["bash -c -T", "bash -c -T"],
  ["zsh -c -O", "zsh -c -O"],
  ["ksh -o -c", "ksh -o -c"],
];

const backstopped = [
  ["bash -- -c", "bash -- -c"],
  ["bash script -c", "bash script -c"],
];

const redirected = [["a redirect before -c", "bash &>/dev/null -c"]];

const quoted = (payload) => `'${payload}'`;

function rows(forms) {
  return forms.flatMap(([form, prefix]) =>
    payloads.map(([what, payload]) => [
      `${form} over ${what}`,
      `${prefix} ${quoted(payload)}`,
    ]),
  );
}

const harnesses = [
  ["Claude bash", shell],
  ["Claude PowerShell", powershell],
  ["Antigravity", antigravity],
];

for (const [label, run] of harnesses) {
  const forms =
    label === "Claude PowerShell"
      ? [...walked, ...backstopped]
      : [...walked, ...backstopped, ...redirected];
  describe(`nested shell walk, ${label}`, () => {
    for (const [name, command] of rows(forms)) {
      test(`denies ${name} within 50 ms`, () => {
        const { decision, ms } = timed(() =>
          label === "Antigravity" ? run(command) : run(command, alpha),
        );
        assert.equal(decision, "deny");
        assert.ok(ms < 50, `${ms} ms`);
      });
    }
  });
}

describe("nested shell walk leaves harmless commands alone", () => {
  const harmless = [
    "bash -lc 'echo hi'",
    "bash -c -- 'ls'",
    "zsh --emulate sh -c 'pwd'",
    "ksh -T 1 -c 'true'",
  ];
  for (const command of harmless) {
    test(`passes ${command}`, () => {
      assert.equal(shell(command, alpha), "pass");
    });
  }
});

const legacyShellDenies = [
  "bash -c",
  "sh -c",
  "zsh -c",
  "dash -c",
  "bash -x -c",
  "bash script -c",
  "bash -- -c",
  "bash -c -c",
];

describe("nested shell walk keeps every 0.2.0 deny", () => {
  for (const [name, command] of rows(legacyShellDenies.map((p) => [p, p]))) {
    test(`still denies ${name}`, () => {
      assert.equal(shell(command, alpha), "deny");
      assert.equal(powershell(command, alpha), "deny");
    });
  }

  const argLists = [
    ["-c", "x"],
    ["-x", "-c", "x"],
    ["-T", "-c", "x"],
    ["-O", "-c", "x"],
    ["-oc", "errexit", "-c", "x"],
    ["-xoc", "errexit", "-c", "x"],
    ["-Oc", "extglob", "-c", "x"],
    ["--", "-c", "x"],
    ["script", "-c", "x"],
    ["&>/dev/null", "-c", "x"],
  ];
  for (const args of argLists) {
    for (const name of ["bash", "sh", "zsh", "dash", "ksh"]) {
      test(`${name} ${args.join(" ")} reads the 0.2.0 operand`, () => {
        const legacy = args.indexOf("-c") + 1;
        assert.ok(commandOperands(args, name).includes(legacy));
      });
    }
  }
});

describe("nested shell walk is linear", () => {
  test("a 30k -ccc token stays under 50 ms in-process", () => {
    const args = [`-${"c".repeat(30000)}`, "x", "-oooo", "y"];
    const started = Date.now();
    commandOperands(args, "bash");
    const ms = Date.now() - started;
    assert.ok(ms < 50, `${ms} ms`);
  });
});
