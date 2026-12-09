import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { runReportCommand } from "../../payload/core/lib/report/cli.mjs";
import { agencyBin } from "../helpers/compiler-fixture.mjs";
import {
  capture,
  fakeSpawn,
  makeReportWorkspace,
  page,
  REPORTS,
  writeAt,
} from "./helpers.mjs";

async function open({ platform, env = {}, spawnOptions, html, exists }) {
  const root = makeReportWorkspace();
  const file = writeAt(
    root,
    `${REPORTS}/t/plan.html`,
    html ?? page({ body: "<p>x</p>" }),
  );
  const io = capture();
  const fake = fakeSpawn(spawnOptions);
  const code = await runReportCommand(
    ["--workspace", root, "open", `${REPORTS}/t/plan.html`],
    { cwd: root, env, platform, spawn: fake.spawn, exists, ...io },
  );
  return {
    code,
    out: io.out.join(""),
    err: io.err.join(""),
    calls: fake.calls,
    file,
  };
}

const present =
  (...paths) =>
  (candidate) =>
    paths.includes(candidate);

const openers = [
  ["darwin", {}, undefined, "/usr/bin/open"],
  [
    "linux",
    { DISPLAY: ":0", PATH: "/usr/bin:/bin" },
    present("/usr/bin/xdg-open"),
    "/usr/bin/xdg-open",
  ],
  [
    "linux",
    { WAYLAND_DISPLAY: "wayland-0", PATH: "/opt/bin:/usr/bin" },
    present("/opt/bin/xdg-open", "/usr/bin/xdg-open"),
    "/opt/bin/xdg-open",
  ],
  [
    "linux",
    { DISPLAY: ":0", PATH: "bin::./tools:/usr/bin" },
    present("bin/xdg-open", "tools/xdg-open", "/usr/bin/xdg-open"),
    "/usr/bin/xdg-open",
  ],
  ["win32", {}, undefined, "C:\\Windows\\explorer.exe"],
  ["win32", { SystemRoot: "D:\\WinNT" }, undefined, "D:\\WinNT\\explorer.exe"],
];

test("open launches an absolute platform opener from the file's folder", async (t) => {
  for (const [platform, env, exists, program] of openers) {
    await t.test(`${platform} ${JSON.stringify(env)}`, async () => {
      const result = await open({ platform, env, exists });
      assert.equal(result.code, 0);
      assert.equal(result.calls.length, 1);
      const [call] = result.calls;
      assert.equal(call.file, program);
      assert.deepEqual(call.args, [result.file]);
      assert.ok(isAbsolute(call.args[0]));
      assert.equal(call.options.shell, undefined);
      assert.equal(call.options.detached, true);
      assert.equal(call.options.stdio, "ignore");
      assert.equal(call.options.cwd, dirname(result.file));
      assert.equal(call.child.unrefCalled, true);
      assert.equal(result.out.trim(), pathToFileURL(result.file).href);
    });
  }
});

test("linux never runs an xdg-open from a relative or empty PATH entry", async () => {
  const result = await open({
    platform: "linux",
    env: { DISPLAY: ":0", PATH: "bin::./tools:." },
    exists: () => true,
  });
  assert.equal(result.code, 0);
  assert.equal(result.calls.length, 0);
  assert.match(result.out, /^file:\/\//);
  assert.match(result.err, /xdg-open not found/);
});

test("open prints only the link without a desktop session", async () => {
  const result = await open({ platform: "linux", env: {} });
  assert.equal(result.code, 0);
  assert.equal(result.calls.length, 0);
  assert.match(result.out, /^file:\/\//);
});

test("open on an unknown platform prints only the link", async () => {
  const result = await open({ platform: "freebsd", env: { DISPLAY: ":0" } });
  assert.equal(result.code, 0);
  assert.equal(result.calls.length, 0);
});

test("a missing opener prints the link and exits 0", async () => {
  const error = Object.assign(new Error("spawn /usr/bin/open ENOENT"), {
    code: "ENOENT",
  });
  const result = await open({
    platform: "darwin",
    spawnOptions: { fail: error },
  });
  assert.equal(result.code, 0);
  assert.match(result.out, /^file:\/\//);
  assert.match(result.err, /not found/);
});

test("any other opener failure exits 1 after the link", async () => {
  const error = Object.assign(new Error("denied"), { code: "EACCES" });
  const result = await open({
    platform: "darwin",
    spawnOptions: { fail: error },
  });
  assert.equal(result.code, 1);
  assert.match(result.out, /^file:\/\//);
  assert.match(result.err, /denied/);
});

test("open never launches a page that fails the check", async () => {
  const result = await open({
    platform: "darwin",
    html: page({ body: "<script>x</script>" }),
  });
  assert.equal(result.code, 1);
  assert.equal(result.calls.length, 0);
  assert.doesNotMatch(result.out, /file:\/\//);
  assert.match(result.err, /:\d+ script/);
});

test("open refuses a folder", async () => {
  const root = makeReportWorkspace();
  writeAt(root, `${REPORTS}/t/plan.html`, page());
  const io = capture();
  const fake = fakeSpawn();
  const code = await runReportCommand(
    ["--workspace", root, "open", `${REPORTS}/t`],
    {
      cwd: root,
      env: {},
      platform: "darwin",
      spawn: fake.spawn,
      ...io,
    },
  );
  assert.equal(code, 1);
  assert.equal(fake.calls.length, 0);
});

test("report with no sub-command prints usage and exits 2", () => {
  const result = spawnSync(process.execPath, [agencyBin, "report"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /report check <file\|folder>/);
  assert.match(result.stderr, /report open <file>/);
});

test("report with a missing path prints usage and exits 2", async () => {
  const io = capture();
  const code = await runReportCommand(["check"], {
    cwd: join("/"),
    env: {},
    ...io,
  });
  assert.equal(code, 2);
});

test("the real binary checks and refuses through the shell-free path", () => {
  const root = makeReportWorkspace();
  writeAt(root, `${REPORTS}/t/plan.html`, page({ body: "<p>x</p>" }));
  writeAt(root, `${REPORTS}/t/bad.html`, page({ body: "<script>x</script>" }));
  const ok = spawnSync(
    process.execPath,
    [
      agencyBin,
      "report",
      "check",
      `${REPORTS}/t/plan.html`,
      "--workspace",
      root,
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(ok.status, 0);
  const no = spawnSync(
    process.execPath,
    [agencyBin, "report", "check", `${REPORTS}/t`, "--workspace", root],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(no.status, 1);
});
