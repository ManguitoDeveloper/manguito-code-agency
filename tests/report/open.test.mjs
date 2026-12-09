import { test } from "node:test";
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { runReportCommand } from "../../payload/core/lib/report/cli.mjs";
import { canonicalPath } from "../../payload/core/lib/canonical-path.mjs";
import { agencyBin } from "../helpers/compiler-fixture.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";
import {
  capture,
  fakeSpawn,
  makeReportWorkspace,
  page,
  REPORTS,
  writeAt,
} from "./helpers.mjs";

async function open({
  platform,
  env = {},
  envOf,
  spawnOptions,
  html,
  exists,
  realpath = (dir) => dir,
  extra = [],
}) {
  const root = makeReportWorkspace();
  for (const [rel, content] of extra) writeAt(root, rel, content);
  const file = writeAt(
    root,
    `${REPORTS}/t/plan.html`,
    html ?? page({ body: "<p>x</p>" }),
  );
  const io = capture();
  const fake = fakeSpawn(spawnOptions);
  const code = await runReportCommand(
    ["--workspace", root, "open", `${REPORTS}/t/plan.html`],
    {
      cwd: root,
      env: envOf === undefined ? env : envOf(root),
      platform,
      spawn: fake.spawn,
      exists,
      realpath,
      ...io,
    },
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

const UNSAFE = new RegExp(`[${String.fromCharCode(27)}\u202a-\u202e]`);
const notSystem = (candidate) => !candidate.startsWith("/usr/");

const openers = [
  ["darwin", {}, undefined, "/usr/bin/open", "/"],
  [
    "linux",
    { DISPLAY: ":0", PATH: "/usr/bin:/bin" },
    present("/usr/bin/xdg-open"),
    "/usr/bin/xdg-open",
    "/",
  ],
  [
    "linux",
    { DISPLAY: ":0", PATH: "/opt/bin" },
    present("/usr/local/bin/xdg-open", "/opt/bin/xdg-open"),
    "/usr/local/bin/xdg-open",
    "/",
  ],
  [
    "linux",
    { WAYLAND_DISPLAY: "wayland-0", PATH: "/opt/bin:/usr/sbin" },
    present("/opt/bin/xdg-open"),
    "/opt/bin/xdg-open",
    "/",
  ],
  [
    "linux",
    { DISPLAY: ":0", PATH: "bin::./tools:/opt/bin" },
    present("bin/xdg-open", "tools/xdg-open", "/opt/bin/xdg-open"),
    "/opt/bin/xdg-open",
    "/",
  ],
  ["win32", {}, undefined, "C:\\Windows\\explorer.exe", "C:\\Windows"],
  [
    "win32",
    { SystemRoot: "D:\\WinNT" },
    undefined,
    "D:\\WinNT\\explorer.exe",
    "D:\\WinNT",
  ],
];

test("open launches an absolute platform opener from a neutral folder", async (t) => {
  for (const [platform, env, exists, program, cwd] of openers) {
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
      assert.equal(call.options.cwd, cwd);
      assert.equal(call.child.unrefCalled, true);
      assert.equal(result.out.trim(), pathToFileURL(result.file).href);
    });
  }
});

test("linux skips an xdg-open from a PATH folder inside the workspace", async () => {
  const result = await open({
    platform: "linux",
    envOf: (root) => ({ DISPLAY: ":0", PATH: `${root}/tools:/opt/bin` }),
    exists: (candidate) =>
      candidate.endsWith("/tools/xdg-open") ||
      candidate === "/opt/bin/xdg-open",
  });
  assert.equal(result.calls[0].file, "/opt/bin/xdg-open");
  const only = await open({
    platform: "linux",
    envOf: (root) => ({ DISPLAY: ":0", PATH: `${root}/tools` }),
    exists: notSystem,
  });
  assert.equal(only.calls.length, 0);
});

test("linux skips a PATH folder that is a symlink into the workspace", async () => {
  const result = await open({
    platform: "linux",
    extra: [["tools/xdg-open", ""]],
    realpath: (dir) => (dir === "/opt/bin" ? dir : canonicalPath(dir)),
    envOf: (root) => {
      const outside = makeTempDir("mca-path-");
      const link = join(outside, "bin");
      symlinkSync(join(root, "tools"), link);
      return { DISPLAY: ":0", PATH: `${link}:/opt/bin` };
    },
    exists: (candidate) =>
      notSystem(candidate) &&
      (candidate.endsWith("/bin/xdg-open") ||
        candidate === "/opt/bin/xdg-open"),
  });
  assert.equal(result.calls[0].file, "/opt/bin/xdg-open");
});

test("linux skips a PATH folder that cannot be resolved", async () => {
  const result = await open({
    platform: "linux",
    env: { DISPLAY: ":0", PATH: "/gone/bin:/opt/bin" },
    realpath: (dir) => {
      if (dir === "/gone/bin") throw new Error("ENOENT");
      return dir;
    },
    exists: (candidate) =>
      notSystem(candidate) && candidate.endsWith("/bin/xdg-open"),
  });
  assert.equal(result.calls[0].file, "/opt/bin/xdg-open");
});

test("a missing or failing opener's name is printed without control characters", async () => {
  const env = { SystemRoot: "D:\\Win\u202eNT\u001b[2J" };
  for (const fail of [
    Object.assign(new Error("gone"), { code: "ENOENT" }),
    Object.assign(new Error("denied"), { code: "EACCES" }),
  ]) {
    const result = await open({
      platform: "win32",
      env,
      spawnOptions: { fail },
    });
    assert.equal(result.err, result.err.replace(UNSAFE, ""));
    assert.match(result.err, /WinNT\[2J\\explorer\.exe/);
  }
});

test("linux never runs an xdg-open from a relative or empty PATH entry", async () => {
  const result = await open({
    platform: "linux",
    env: { DISPLAY: ":0", PATH: "bin::./tools:." },
    exists: notSystem,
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
