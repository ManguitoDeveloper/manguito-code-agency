import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeHookWorld, parseOut } from "../helpers/hooks-fixture.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
writeFileSync(join(ws, "alpha", ".git", "HEAD"), "ref: refs/heads/main\n");
symlinkSync(world.engine, join(ws, "engine-link"));

const privateKey = `${"-".repeat(5)}BEGIN ${"RSA"} PRIVATE KEY${"-".repeat(5)}\nabc`;
const awsKey = `key = "${"AKIA"}${"IOSFODNN7EXAMPLE"}"`;
const githubToken = `token = "${"ghp_"}${"a1".repeat(20)}"`;
const stripeKey = `${"sk_"}${"live_"}${"a1b2".repeat(6)}`;

function decision(stdin) {
  const out = parseOut(world.run("claude", "pre-tool", stdin));
  return out?.hookSpecificOutput.permissionDecision ?? "pass";
}

function shell(command, cwd = `${ws}/alpha`) {
  return decision(
    world.fixture("claude", "pre-tool-bash", { cwd, tool_input: { command } }),
  );
}

function write(path, content, tool = "Write") {
  return decision(
    world.fixture("claude", "pre-tool-write", {
      tool_name: tool,
      tool_input: { file_path: path, content },
    }),
  );
}

const shellMatrix = [
  ["root delete", "rm -rf /", "deny"],
  ["home delete", "rm -rf ~", "deny"],
  ["home variable", "rm -rf $HOME", "deny"],
  ["home variable braces", "rm -fr ${HOME}/", "deny"],
  ["workspace delete", `rm -rf ${ws}`, "deny"],
  ["repo delete", `rm -rf ${ws}/alpha`, "deny"],
  ["parent delete", "rm -rf ..", "deny"],
  ["current repo delete", "rm -rf .", "deny"],
  ["glob in repo root", "rm -rf ./*", "deny"],
  ["bare glob in repo root", "rm -r *", "deny"],
  ["long flag", "rm --recursive --force .", "deny"],
  ["after cd", `cd ${ws} && rm -rf .`, "deny"],
  ["prefixed", "FOO=1 sudo rm -rf /", "deny"],
  ["nested shell", `bash -c "rm -rf ${ws}"`, "deny"],
  ["force push main", "git push --force origin main", "deny"],
  ["short force push master", "git push -f origin HEAD:master", "deny"],
  ["lease on main", "git push --force-with-lease origin main", "deny"],
  ["plus refspec", "git push origin +main", "deny"],
  ["force push current protected branch", "git push --force", "deny"],
  ["git -C force push", `git -C ${ws}/alpha push -f`, "deny"],
  ["init at workspace root", "git init", "deny", ws],
  ["init dot", "git init .", "deny", ws],
  ["init with -C", `git -C ${ws} init`, "deny"],
  ["init with branch flag", "git init -b main ..", "deny"],
  ["drop database", 'psql -c "DROP DATABASE prod"', "deny"],
  ["drop schema lower", "echo 'drop schema public cascade' | psql", "deny"],
  ["redirect into core", "echo x > .agents/core/y", "deny", ws],
  ["redirect with space", `echo x >> ${ws}/.agents/core/y`, "deny"],
  ["remove in core", `rm ${ws}/.agents/core/rules/x.md`, "deny"],
  [
    "sed in skill",
    `sed -i s/a/b/ ${ws}/.agents/skills/agency-test/SKILL.md`,
    "deny",
  ],
  ["copy into engine", `cp /tmp/x ${world.engine}/y`, "deny"],
  ["tee into engine", `echo x | tee ${world.engine}/z`, "deny"],
  ["reset hard", "git reset --hard HEAD~1", "ask"],
  ["clean fdx", "git clean -fdx", "ask"],
  ["clean fd", "git clean -fd", "ask"],
  ["status", "git status --short", "pass"],
  ["remove build output", "rm -rf node_modules dist", "pass"],
  ["remove inside repo", `rm -rf ${ws}/alpha/dist`, "pass"],
  ["glob inside folder", "rm -rf src/*", "pass"],
  ["remove temp", "rm -rf /tmp/mca-guard-sandbox", "pass"],
  ["push feature", "git push origin feature", "pass"],
  ["force push feature", "git push --force origin feature", "pass"],
  ["lease on feature", "git push --force-with-lease origin feat/x", "pass"],
  ["init nested repo", "git init sub", "pass"],
  ["read core", "cat .agents/core/rules/x.md > /tmp/out.txt", "pass", ws],
  ["list core", "ls .agents/core", "pass", ws],
  ["copy out of core", `cp ${ws}/.agents/core/x /tmp/x`, "pass"],
  ["stderr redirect", "ls missing 2>&1 >/dev/null", "pass"],
  ["select", 'psql -c "select 1"', "pass"],
  ["empty", "", "pass"],
];

for (const [name, command, expected, cwd] of shellMatrix) {
  test(`guard shell: ${name}`, () => {
    assert.equal(shell(command, cwd), expected, command);
  });
}

test("guard shell: delete in the workspace root with a glob", () => {
  assert.equal(shell("rm -rf *", ws), "deny");
  assert.equal(shell("rm -rf alpha/*", ws), "deny");
});

const writeMatrix = [
  ["core file", `${ws}/.agents/core/lib/x.mjs`, "x = 1", "deny"],
  ["agency skill", `${ws}/.agents/skills/agency-test/SKILL.md`, "x", "deny"],
  [
    "engine file",
    join(world.engine, "versions", "v1", "x.mjs"),
    "x = 1",
    "deny",
  ],
  ["through a symlink", `${ws}/engine-link/x.mjs`, "x = 1", "deny"],
  ["private key", `${ws}/alpha/src/a.pem`, privateKey, "deny"],
  ["aws key", `${ws}/alpha/src/a.mjs`, awsKey, "deny"],
  ["github token", `${ws}/alpha/src/a.mjs`, githubToken, "deny"],
  ["stripe key", `${ws}/alpha/src/a.mjs`, stripeKey, "deny"],
  ["env secret", `${ws}/alpha/.env`, "API_TOKEN=abcd1234efgh5678\n", "deny"],
  [
    "env export",
    `${ws}/alpha/.env.local`,
    "export DB_PASSWORD='s3cr3tvalue99'\n",
    "deny",
  ],
  [
    "env example",
    `${ws}/alpha/.env.example`,
    "API_TOKEN=abcd1234efgh5678\n",
    "pass",
  ],
  ["env placeholder", `${ws}/alpha/.env`, "API_TOKEN=changeme\n", "pass"],
  ["env plain setting", `${ws}/alpha/.env`, "PORT=300000000\n", "pass"],
  ["plain source", `${ws}/alpha/src/a.mjs`, "export const a = 1;\n", "pass"],
  ["user skill", `${ws}/.agents/skills/my-skill/SKILL.md`, "x", "pass"],
  ["plan file", `${ws}/.agents/state/plans/p.md`, "x", "pass"],
  ["kit config", `${ws}/.agents/kit.json`, "{}", "pass"],
];

for (const [name, path, content, expected] of writeMatrix) {
  test(`guard write: ${name}`, () => {
    assert.equal(write(path, content), expected);
    assert.equal(write(path, content, "Edit"), expected);
  });
}

test("guard denies carry a reason and never leak the secret", () => {
  const out = parseOut(
    world.run(
      "claude",
      "pre-tool",
      world.fixture("claude", "pre-tool-write", {
        tool_input: { file_path: `${ws}/alpha/src/a.mjs`, content: awsKey },
      }),
    ),
  );
  const reason = out.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /secret/);
  assert.ok(!reason.includes("IOSFODNN7EXAMPLE"));
});

test("guard honours kit options and switches", () => {
  const custom = makeHookWorld({
    kit: {
      gates: {
        guard: {
          protectedBranches: ["release"],
          readOnlyPaths: ["alpha/vendor/**"],
        },
      },
    },
  });
  mkdirSync(join(custom.workspace, "alpha"), { recursive: true });
  const run = (tool_input, extraEnv) =>
    custom.run(
      "claude",
      "pre-tool",
      custom.fixture("claude", "pre-tool-bash", {
        cwd: `${custom.workspace}/alpha`,
        tool_input,
      }),
      extraEnv,
    );
  assert.equal(run({ command: "git push -f origin main" }), "");
  assert.notEqual(run({ command: "git push -f origin release" }), "");
  assert.notEqual(
    custom.run(
      "claude",
      "pre-tool",
      custom.fixture("claude", "pre-tool-write", {
        tool_input: {
          file_path: `${custom.workspace}/alpha/vendor/x.js`,
          content: "x",
        },
      }),
    ),
    "",
  );
  assert.equal(
    run({ command: "git push -f origin release" }, { AGENCY_SKIP_GUARD: "1" }),
    "",
  );
  custom.cleanup();
});

test("guard disabled in kit.json passes everything", () => {
  const off = makeHookWorld({ kit: { gates: { guard: { enabled: false } } } });
  const out = off.run(
    "claude",
    "pre-tool",
    off.fixture("claude", "pre-tool-bash", {
      tool_input: { command: "rm -rf /" },
    }),
  );
  assert.equal(out, "");
  off.cleanup();
});

test("guard regexes stay linear on hostile input", () => {
  const hostile = "A".repeat(200_000);
  const started = Date.now();
  assert.equal(write(`${ws}/alpha/.env`, `${hostile}=${hostile}\n`), "pass");
  assert.equal(
    write(
      `${ws}/alpha/src/a.mjs`,
      `${"-".repeat(50_000)}BEGIN ${"A ".repeat(50_000)}`,
    ),
    "pass",
  );
  assert.equal(shell(`echo ${"drop ".repeat(40_000)}`), "pass");
  assert.ok(Date.now() - started < 3000);
});
