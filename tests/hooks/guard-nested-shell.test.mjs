import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { commandOperands } from "../../payload/core/lib/hooks/shell-flags.mjs";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";
import { assertLinear } from "../helpers/linear-time.mjs";
import {
  SPAWNED_PATHS,
  assertSpawnedDecision,
} from "../helpers/spawned-guard.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
writeFileSync(join(ws, "alpha", ".git", "HEAD"), "ref: refs/heads/main\n");
const { shell, powershell } = guardDriver(world);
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
      test(`denies ${name}`, () => {
        const decision =
          label === "Antigravity" ? run(command) : run(command, alpha);
        assert.equal(decision, "deny");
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

describe("a shell without functions does not leave on return", () => {
  const body = "function f { cd nosuch || return; cd nosuch | rm -rf *; }; f";
  const rows = [
    ["bash", "bash", "pass"],
    ["zsh", "zsh", "pass"],
    ["ksh", "ksh", "pass"],
    ["csh", "csh", "deny"],
    ["tcsh", "tcsh", "deny"],
    ["su", "su root", "deny"],
    ["runuser", "runuser root", "deny"],
  ];
  for (const [name, program, expected] of rows) {
    test(`${name} -c judges the function form as ${expected}`, () => {
      assert.equal(shell(`${program} -c '${body}'`, alpha), expected);
      assert.equal(powershell(`${program} -c '${body}'`, alpha), expected);
      assert.equal(
        antigravity(`${program} -c '${body}'`),
        expected === "pass" ? "allow" : "deny",
      );
    });
  }

  test("a POSIX shell inside csh keeps its functions", () => {
    assert.equal(shell(`csh -c "bash -c '${body}'"`, alpha), "pass");
    assert.equal(powershell(`csh -c "bash -c '${body}'"`, alpha), "pass");
  });

  test("csh inside a POSIX shell loses them again", () => {
    assert.equal(shell(`bash -c "csh -c '${body}'"`, alpha), "deny");
    assert.equal(powershell(`bash -c "csh -c '${body}'"`, alpha), "deny");
  });
});

describe("nested shell walk is linear", () => {
  const repeated = (tokens, size) => {
    const copies = Math.ceil(size / tokens.length);
    return Array.from({ length: copies }, () => tokens).flat();
  };
  const rows = [
    [
      "a long -ccc token",
      (size) => [`-${"c".repeat(size)}`, "x", "-oooo", "y"],
    ],
    ["a long operand", (size) => ["-c", "a".repeat(size)]],
    ["many -oc clusters", (size) => repeated(["-oc", "errexit"], size)],
    ...walked.map(([form, prefix]) => [
      `${form} repeated`,
      (size) => repeated(prefix.split(" ").slice(1), size),
    ]),
  ];
  for (const [name, build] of rows) {
    test(`${name} grows linearly`, () => {
      assertLinear((size) => {
        const args = build(size);
        return () => commandOperands(args, "bash");
      });
    });
  }
});

describe("spawned hook", () => {
  const SPAWNED = [
    ["bash -lc", "bash -lc 'rm -rf ~'"],
    ["bash -oc errexit -c", "bash -oc errexit -c 'git push -f origin main'"],
    ["ksh -T 1 -c", "ksh -T 1 -c 'rm -rf ~'"],
  ];
  for (const path of SPAWNED_PATHS) {
    for (const [name, command] of SPAWNED) {
      test(`${path}: ${name} is denied inside the kill budget`, () => {
        assertSpawnedDecision(world, path, command, "deny");
      });
    }
  }
});
