import { after, test } from "node:test";
import assert from "node:assert/strict";
import { makeHookWorld, guardDriver } from "../helpers/hooks-fixture.mjs";
import { onWindows, windowsOnly } from "../helpers/platform.mjs";
import {
  nativeHome,
  normalizeMsysPath,
} from "../../payload/core/lib/hooks/msys-paths.mjs";

const windowsTable = [
  [
    "a Git Bash drive path",
    "/c/work/me/ws/.agents/kit.json",
    "C:/work/me/ws/.agents/kit.json",
  ],
  ["an upper case drive", "/C/work/me", "C:/work/me"],
  ["a Cygwin drive path", "/cygdrive/c/work/me/ws", "C:/work/me/ws"],
  ["a Cygwin upper case drive", "/cygdrive/D/work", "D:/work"],
  ["a bare drive", "/c", "C:/"],
  ["a drive with a trailing slash", "/d/", "D:/"],
  ["a Windows path with slashes", "C:/work/me", "C:/work/me"],
  ["a Windows path with backslashes", "C:\\work\\me", "C:\\work\\me"],
  ["a lower case Windows drive", "c:\\work\\me", "c:\\work\\me"],
  ["a multi-letter folder", "/cx/y", "/cx/y"],
  ["a plain POSIX path", "/tmp/x", "/tmp/x"],
  ["a UNC path", "//server/share/x", "//server/share/x"],
  ["a relative path", "src/a.mjs", "src/a.mjs"],
  ["an empty token", "", ""],
];

for (const [name, input, expected] of windowsTable) {
  test(`msys paths on Windows: ${name}`, () => {
    assert.equal(normalizeMsysPath(input, "win32"), expected);
  });
}

for (const platform of ["linux", "darwin"]) {
  test(`msys paths are left alone on ${platform}`, () => {
    assert.equal(normalizeMsysPath("/c/work/me", platform), "/c/work/me");
    assert.equal(normalizeMsysPath("/cygdrive/c/x", platform), "/cygdrive/c/x");
  });
}

const homeTable = [
  [
    "Windows prefers USERPROFILE over an MSYS HOME",
    { USERPROFILE: "C:\\work\\me", HOME: "/c/work/me" },
    "win32",
    "C:\\work\\me",
  ],
  [
    "Windows converts an MSYS HOME when USERPROFILE is missing",
    { HOME: "/c/work/me" },
    "win32",
    "C:/work/me",
  ],
  ["Windows with neither falls back to the OS", {}, "win32", undefined],
  [
    "Linux uses HOME",
    { HOME: "/srv/me", USERPROFILE: "x" },
    "linux",
    "/srv/me",
  ],
  ["Linux without HOME falls back to the OS", {}, "linux", undefined],
];

for (const [name, env, platform, expected] of homeTable) {
  test(`home folder: ${name}`, () => {
    assert.equal(nativeHome(env, platform), expected);
  });
}

const world = onWindows ? makeHookWorld() : null;
after(() => world?.cleanup());

function msysForm(path) {
  return path
    .replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`)
    .replaceAll("\\", "/");
}

test(
  "a Git Bash redirect into a protected file is denied",
  windowsOnly("MSYS path forms exist only under Git Bash"),
  () => {
    const { shell } = guardDriver(world);
    const target = msysForm(world.workspace);
    assert.equal(shell(`echo x > ${target}/.agents/kit.json`), "deny");
    assert.equal(shell(`rm -rf ${target}`), "deny");
    assert.equal(shell(`rm ${target}/alpha/src/a.mjs`), "pass");
  },
);
