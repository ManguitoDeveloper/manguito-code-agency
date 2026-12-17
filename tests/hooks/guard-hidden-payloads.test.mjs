import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";
import {
  EXPANDED_COPROCS,
  harnessesFor,
  payloadsFor,
} from "../helpers/guard-tables.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const driver = guardDriver(world);
const HARNESSES = harnessesFor(driver);
const CLI = ".agents/core/bin/agency.mjs";
const KIT = `${ws}/.agents/kit.json`;

function table(title, rows) {
  describe(title, () => {
    for (const [name, command, expected] of rows) {
      for (const [harness, run] of HARNESSES) {
        test(`${name} on ${harness}`, () => {
          assert.equal(run(command), expected);
        });
      }
    }
  });
}

table("a subshell behind a keyword is read", [
  ["if", "if true; then (rm -rf ~); fi", "deny"],
  ["else", "if false; then :; else (rm -rf ~); fi", "deny"],
  ["while", "while true; do (git push -f origin main); break; done", "deny"],
  ["for", `for x in a; do (touch ${KIT}); done`, "deny"],
  ["case", "case x in x) (rm -rf ~);; esac", "deny"],
  ["a negation", "! (rm -rf ~)", "deny"],
  ["time", "time (rm -rf ~)", "deny"],
  ["a brace group", "{ (rm -rf ~) }", "deny"],
  ["coproc", "coproc (rm -rf ~)", "deny"],
  ["a named coproc", "coproc N (rm -rf ~)", "deny"],
  ["a named coproc glued to the paren", "coproc foo(rm -rf ~)", "deny"],
  [
    "a glued named coproc after then",
    "if true;then coproc foo(rm -rf ~);fi",
    "deny",
  ],
  [
    "a glued named coproc and a force push",
    "coproc foo(git push -f origin main)",
    "deny",
  ],
  ["time with a flag glued to the paren", "time -p(rm -rf ~)", "deny"],
  [
    "time with a flag and a force push",
    "time -p(git push -f origin main)",
    "deny",
  ],
  ["a function with a glued subshell body", "f(){(rm -rf ~);};f", "deny"],
  ["a condition", "if (rm -rf ~); then true; fi", "deny"],
  ["a spaced subshell", "if true; then ( rm -rf ~ ); fi", "deny"],
  ["nested subshells", "if true; then ( ( rm -rf ~ ) ); fi", "deny"],
  ["glued subshells", "if true; then ((rm -rf ~)); fi", "deny"],
  [
    "a redirect after the subshell",
    "if true; then (rm -rf ~) >/dev/null; fi",
    "deny",
  ],
  [
    "a subshell with a redirect and no keyword",
    "(rm -rf ~) > /dev/null",
    "deny",
  ],
  ["spaced subshells and no keyword", "( (rm -rf ~) )", "deny"],
  [
    "a quoted paren before the payload",
    'if true; then (echo ")"; rm -rf ~); fi',
    "deny",
  ],
  [
    "a child repo kit CLI",
    `if true; then (cd alpha && node ${CLI} doctor); fi`,
    "ask",
  ],
  [
    "a subshell that stays out of the way",
    "if true; then (echo hi); fi",
    "pass",
  ],
  ["a subshell in a loop", "for i in 1 2; do (cd alpha && ls); done", "pass"],
  ["an arithmetic test", "if ((x>1)); then echo hi; fi", "pass"],
  ["an arithmetic loop", "while ((i<3)); do ((i++)); done", "pass"],
  ["an arithmetic for", "for ((i=0;i<3;i++)); do echo $i; done", "pass"],
  [
    "a substitution inside a subshell",
    "if true; then (echo $(date)); fi",
    "pass",
  ],
  [
    "a subshell cd does not leak",
    `if true; then (cd alpha && ls); fi; node ${CLI} doctor`,
    "pass",
  ],
  [
    "a subshell cd in braces does not leak",
    `{ (cd alpha) }; node ${CLI} doctor`,
    "pass",
  ],
]);

table("a coproc followed by many parentheses is read", [
  [
    "a deep subshell",
    `coproc x${"(".repeat(11)}rm -rf ~${")".repeat(11)}`,
    "deny",
  ],
]);

table(
  "a coproc named by an expansion is read",
  EXPANDED_COPROCS.flatMap(([name, open, close]) =>
    payloadsFor(ws).map(([payloadName, payload]) => [
      `${name} around ${payloadName}`,
      `${open}${payload}${close}`,
      "deny",
    ]),
  ),
);

table("a backslash line break does not hide a command", [
  ["sudo", "sudo \\\n  rm -rf ~", "deny"],
  ["git", "git \\\n  push -f origin main", "deny"],
  ["env", "env FOO=1 \\\n  git push -f origin main", "deny"],
  ["if", "if true; then \\\n  rm -rf ~; fi", "deny"],
  ["a brace group", "{ \\\n  rm -rf ~; }", "deny"],
  ["an argument", "rm -rf \\\n~", "deny"],
  ["a kit path", `touch \\\n${KIT}`, "deny"],
  ["a CRLF break", "git \\\r\n  push -f origin main", "deny"],
  ["two breaks", "git \\\n  push \\\n  -f origin main", "deny"],
  [
    "inside a double quoted script",
    'bash -c "git \\\n  push -f origin main"',
    "deny",
  ],
  ["inside double quotes", 'echo "a \\\nb"; git push -f origin main', "deny"],
  ["a break before a chain", "ls \\\n && rm -rf ~", "deny"],
  ["a kit CLI after a chain", `cd alpha && \\\n  node ${CLI} doctor`, "ask"],
  ["a plain continued command", "echo hi \\\n  there", "pass"],
  ["a continued test run", "pnpm \\\n  test", "pass"],
  ["a single quoted break", "echo 'a \\\nb'; ls", "pass"],
  ["a single quoted break before a delete", "echo 'a \\\nb'; rm -rf ~", "deny"],
]);

table("a helper function that runs its arguments is read", [
  [
    "a retry loop",
    'retry() { for i in 1 2 3; do "$@" && return 0; sleep 1; done; return 1; }; retry git push -f origin main',
    "deny",
  ],
  ["a logging wrapper", 'run() { echo "+ $*"; "$@"; }; run rm -rf ~', "deny"],
  ["an unquoted list", "run() { $@; }; run rm -rf ~", "deny"],
  ["an unquoted star", "run() { $*; }; run rm -rf ~", "deny"],
  ["a joined list as a script", 'run() { sh -c "$*"; }; run rm -rf ~', "deny"],
  ["a positional script", "run() { sh -c \"$1\"; }; run 'rm -rf ~'", "deny"],
  ["a positional word", "run() { $1 -rf ~; }; run rm", "deny"],
  ["a positional operand", 'run() { rm -rf "$1"; }; run ~', "deny"],
  ["a braced positional", 'run() { rm -rf "${1}"; }; run ~', "deny"],
  ["a command wrapper", 'run() { command "$@"; }; run rm -rf ~', "deny"],
  ["sudo inside the body", 'run() { sudo "$@"; }; run rm -rf ~', "deny"],
  [
    "a helper calling a helper",
    'g() { "$@"; }; f() { g "$@"; }; f rm -rf ~',
    "deny",
  ],
  [
    "a kit write through the helper",
    `run() { "$@"; }; run touch ${KIT}`,
    "deny",
  ],
  [
    "a subshell helper in a child repo",
    `in_alpha() { (cd alpha && "$@"); }; in_alpha node ${CLI} doctor`,
    "ask",
  ],
  ["a shift before the call", 'run() { shift; "$@"; }; run x rm -rf ~', "ask"],
  ["an expansion with a default", "run() { ${1:-rm} -rf ~; }; run", "ask"],
  [
    "a retry of a test run",
    'retry() { for i in 1 2 3; do "$@" && return 0; sleep 1; done; return 1; }; retry pnpm test',
    "pass",
  ],
  [
    "a logging wrapper of a test run",
    'run() { echo "+ $*"; "$@"; }; run pnpm test',
    "pass",
  ],
  ["arguments only echoed", 'say() { echo "[$1] $*"; }; say info hi', "pass"],
  ["a plain function", "run() { pnpm test; }; run", "pass"],
]);
