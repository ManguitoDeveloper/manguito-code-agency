import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const { shell, write, mcp, timed } = guardDriver(world);

function git(cwd, ...args) {
  const run = spawnSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      `user.email=${["t", "example.test"].join(String.fromCharCode(64))}`,
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
}

function repoOn(name, branch, { detached = false } = {}) {
  const dir = join(ws, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-b", branch);
  if (detached) {
    git(dir, "commit", "--allow-empty", "-m", "x");
    git(dir, "checkout", "--detach");
  }
  return dir;
}

const onMain = repoOn("on-main", "main");
const onFeature = repoOn("on-feature", "feature");
const detached = repoOn("detached", "main", { detached: true });

const pushMatrix = [
  ["force to HEAD on main", "git push --force origin HEAD", onMain, "deny"],
  ["short force to @ on main", "git push -f origin @", onMain, "deny"],
  ["plus refspec HEAD on main", "git push origin +HEAD", onMain, "deny"],
  ["plus refspec @ on main", "git push origin +@", onMain, "deny"],
  [
    "lease to HEAD on main",
    "git push --force-with-lease origin HEAD",
    onMain,
    "deny",
  ],
  [
    "HEAD with a protected destination",
    "git push -f origin HEAD:main",
    onFeature,
    "deny",
  ],
  [
    "force to HEAD on a feature",
    "git push --force origin HEAD",
    onFeature,
    "pass",
  ],
  ["plain push of HEAD on main", "git push origin HEAD", onMain, "pass"],
  [
    "force to HEAD when detached",
    "git push --force origin HEAD",
    detached,
    "ask",
  ],
  [
    "force to HEAD outside a repository",
    "git push --force origin HEAD",
    world.home,
    "ask",
  ],
];

for (const [name, command, cwd, expected] of pushMatrix) {
  test(`guard push: ${name}`, () => {
    assert.equal(shell(command, cwd), expected, command);
  });
}

const redirectRows = [
  ["clobber redirect", "echo x >| .mcp.json", "deny"],
  ["clobber redirect without a space", "echo x >|.mcp.json", "deny"],
  ["both-streams redirect", "echo x &> .mcp.json", "deny"],
  ["both-streams append", "echo x &>> .mcp.json", "deny"],
  ["both-streams without a space", "echo x &>.mcp.json", "deny"],
  ["clobber redirect elsewhere", "echo x >| /tmp/mca-out.txt", "pass"],
  ["both-streams redirect elsewhere", "ls &> /dev/null", "pass"],
  ["pipe after a duplicated stream", "ls 2>&1 | cat", "pass"],
];

for (const [name, command, expected] of redirectRows) {
  test(`guard redirect: ${name}`, () => {
    assert.equal(shell(command), expected, command);
  });
}

test("guard protects settings.local.json from Write and shell", () => {
  assert.equal(write(`${ws}/.claude/settings.local.json`, "{}"), "deny");
  assert.equal(
    write(`${ws}/.claude/settings.local.json`, "{}", "Edit"),
    "deny",
  );
  assert.equal(
    shell("echo x > ../.claude/settings.local.json", `${ws}/alpha`),
    "deny",
  );
});

const caseProbe = join(world.home, "Case-Probe");
writeFileSync(caseProbe, "");
const caseFolding = existsSync(join(world.home, "case-probe"));

const caseRows = [
  [".CLAUDE/Settings.json", `${ws}/.CLAUDE/Settings.json`],
  [".mcp.JSON", `${ws}/.mcp.JSON`],
  [".agents/KIT.LOCK.json", `${ws}/.agents/KIT.LOCK.json`],
  [".agents/skills/Agency-plan", `${ws}/.agents/skills/Agency-plan/SKILL.md`],
  ["the engine folder", join(world.home, "ENGINE", "versions", "x.mjs")],
];

for (const [name, path] of caseRows) {
  test(`guard denies a differently cased path: ${name}`, (t) => {
    if (!caseFolding) t.skip("the temp filesystem is case-sensitive");
    assert.equal(write(path, "{}"), "deny");
  });
}

const slowRows = [
  [
    "a 64 KB junk key before a protected path",
    () =>
      mcp("mcp__fs__write_file", {
        a_path: "a/".repeat(32_000),
        path: ".mcp.json",
        content: "{}",
      }),
  ],
  ["a 64 KB Write path", () => write(`${ws}/${"a/".repeat(32_000)}`)],
  ["a Write path of 300 segments", () => write(`${ws}/${"a/".repeat(300)}x`)],
  ["a Write path of 5000 characters", () => write(`${ws}/${"a".repeat(5000)}`)],
  [
    "an MCP call naming 100 paths",
    () =>
      mcp("mcp__fs__write_file", {
        src: Array.from({ length: 100 }, (_, i) => `${ws}/alpha/f${i}`),
      }),
  ],
  ["one 32 KB shell token", () => shell(`touch ${"a".repeat(32_000)}`)],
];

for (const [name, call] of slowRows) {
  test(`guard asks within a second on ${name}`, () => {
    const { decision, ms } = timed(call);
    assert.equal(decision, "ask");
    assert.ok(ms < 1000, `${ms} ms`);
  });
}

test("guard denies within a second a protected redirect after a long token", () => {
  const { decision, ms } = timed(() =>
    shell(`touch ${"a/".repeat(15_500)}; echo x > .mcp.json`),
  );
  assert.equal(decision, "deny");
  assert.ok(ms < 1000, `${ms} ms`);
});

test("guard still passes a call with a handful of ordinary paths", () => {
  assert.equal(
    mcp("mcp__fs__write_file", {
      src: [`${ws}/alpha/a`, `${ws}/alpha/b`],
      path: `${ws}/alpha/src/c.mjs`,
      content: "x",
    }),
    "pass",
  );
});

const mcpNames = [
  ["find_and_replace", "deny"],
  ["search_and_replace", "deny"],
  ["get_or_set_file", "deny"],
  ["fetch_to_file", "deny"],
  ["fetch_and_save", "deny"],
  ["read_and_write", "deny"],
  ["fileInsert", "deny"],
  ["readerOverwrite", "deny"],
  ["read_file", "pass"],
  ["get_file_contents", "pass"],
  ["list_directory", "pass"],
  ["search_files", "pass"],
  ["readTextFile", "pass"],
  ["describe_table", "pass"],
];

for (const [tool, expected] of mcpNames) {
  test(`guard mcp classification: ${tool}`, () => {
    const input =
      expected === "pass"
        ? { path: `${ws}/.mcp.json` }
        : { path: `${ws}/.mcp.json`, dest: `${ws}/.mcp.json` };
    assert.equal(mcp(`mcp__srv__${tool}`, input), expected);
  });
}

const protectedFile = `${ws}/.mcp.json`;
const payloadRows = [
  ["fetch", { url: "http://x", dest: protectedFile }, "deny"],
  ["get_url", { url: "http://x", output_path: protectedFile }, "deny"],
  ["show_page", { url: "http://x", save_path: protectedFile }, "deny"],
  ["get", { url: "http://x", output: protectedFile }, "deny"],
  ["fetch", { url: "http://x", out: protectedFile }, "deny"],
  ["read", { path: protectedFile, content: "{}" }, "deny"],
  ["list", { path: protectedFile, text: "{}" }, "deny"],
  ["read", { path: protectedFile, content: "" }, "pass"],
  ["read", { path: protectedFile, timeout: 5 }, "pass"],
  ["fetch", { url: "http://x", dest: "" }, "pass"],
];

for (const [tool, input, expected] of payloadRows) {
  test(`guard mcp read-named tool ${tool} ${JSON.stringify(Object.keys(input))} is ${expected}`, () => {
    assert.equal(mcp(`mcp__srv__${tool}`, input), expected);
  });
}
