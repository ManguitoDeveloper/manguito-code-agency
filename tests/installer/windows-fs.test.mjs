import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, openSync as realOpen, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalPath } from "../../payload/core/lib/canonical-path.mjs";
import {
  clearReadOnly,
  removeTree,
  renameRetry,
  retryTransient,
  unlinkRetry,
} from "../../payload/core/lib/fs-retry.mjs";
import {
  currentId,
  EngineCurrentError,
  flipCurrent,
  makeLink,
  pointsAt,
  readCurrentTarget,
  recoverCurrent,
} from "../../payload/core/lib/engine-current.mjs";
import { acquireLock } from "../../payload/core/lib/lock.mjs";
import { lockMac } from "../../payload/core/lib/lock-verify.mjs";
import {
  engineLocationWarnings,
  missingParentHint,
} from "../../src/installer/engine-location.mjs";
import { linkSpecs } from "../../src/installer/links.mjs";
import { nodeVersionProblem } from "../../src/node-version.mjs";
import { makeSandbox } from "../helpers/installer-fixture.mjs";

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function recorder() {
  const calls = [];
  const sleeps = [];
  const record =
    (name, behaviour = () => undefined) =>
    (...args) => {
      calls.push([name, ...args]);
      return behaviour(...args);
    };
  return { calls, sleeps, record, sleep: (ms) => sleeps.push(ms) };
}

function failingTimes(count, code, then = () => "done") {
  let left = count;
  return () => {
    if (left > 0) {
      left -= 1;
      throw failure(code);
    }
    return then();
  };
}

test("canonicalPath uses the native realpath on win32 only", () => {
  const realpath = (path) => `js:${path}`;
  const native = (path) => `native:${path}`;
  assert.equal(
    canonicalPath("c:\\users\\me", { platform: "win32", realpath, native }),
    "native:c:\\users\\me",
  );
  assert.equal(
    canonicalPath("/srv/me", { platform: "linux", realpath, native }),
    "js:/srv/me",
  );
});

test("a workspace named in another letter case gets the same canonical path on win32", () => {
  const native = (path) => path.replace(/^c:/i, "C:").toLowerCase();
  const options = { platform: "win32", realpath: String, native };
  assert.equal(
    canonicalPath("c:\\Users\\Me\\WS", options),
    canonicalPath("C:\\users\\me\\ws", options),
  );
});

test("lock signatures match for workspace paths that differ only in case on win32", () => {
  const native = (path) => path.toLowerCase();
  const sign = (workspace) =>
    lockMac({ a: 1 }, Buffer.from("k"), workspace, (path) =>
      canonicalPath(path, { platform: "win32", native }),
    );
  assert.equal(sign("C:\\Users\\Me\\WS"), sign("c:\\users\\me\\ws"));
  assert.notEqual(sign("C:\\Users\\Me\\WS"), sign("C:\\Users\\Me\\Other"));
});

test("rename retries EBUSY three times then succeeds on win32", () => {
  const { calls, sleeps, record, sleep } = recorder();
  const rename = record("rename", failingTimes(3, "EBUSY"));
  renameRetry("a", "b", { platform: "win32", rename, sleep });
  assert.equal(calls.length, 4);
  assert.equal(sleeps.length, 3);
});

for (const [platform, code, attempts] of [
  ["linux", "EBUSY", 1],
  ["linux", "EPERM", 1],
  ["win32", "ENOENT", 1],
  ["win32", "EEXIST", 1],
]) {
  test(`rename does not retry ${code} on ${platform}`, () => {
    const { calls, record, sleep } = recorder();
    const rename = record("rename", failingTimes(99, code));
    assert.throws(() => renameRetry("a", "b", { platform, rename, sleep }), {
      code,
    });
    assert.equal(calls.length, attempts);
  });
}

test("rename gives up after the retry budget and rethrows", () => {
  const { calls, sleeps, record, sleep } = recorder();
  const rename = record("rename", failingTimes(999, "EPERM"));
  assert.throws(
    () => renameRetry("a", "b", { platform: "win32", rename, sleep }),
    { code: "EPERM" },
  );
  assert.ok(sleeps.reduce((sum, ms) => sum + ms, 0) >= 1000);
  assert.ok(calls.length > 3);
});

test("unlink and arbitrary operations retry on win32", () => {
  const { calls, record, sleep } = recorder();
  const unlink = record("unlink", failingTimes(2, "EACCES"));
  unlinkRetry("f", { platform: "win32", unlink, sleep });
  assert.equal(calls.length, 3);
  assert.equal(
    retryTransient(
      failingTimes(1, "EPERM", () => 7),
      {
        platform: "win32",
        sleep,
      },
    ),
    7,
  );
});

test("removeTree clears the read-only attribute and retries when rm is refused on win32", () => {
  const { calls, record, sleep } = recorder();
  const rm = record("rm", failingTimes(1, "EPERM"));
  const makeWritable = record("writable");
  removeTree("v", { platform: "win32", rm, makeWritable, sleep });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["rm", "writable", "rm"],
  );
});

test("removeTree does not touch attributes on linux and surfaces the error", () => {
  const { calls, record } = recorder();
  const rm = record("rm", failingTimes(1, "EPERM"));
  const makeWritable = record("writable");
  assert.throws(
    () => removeTree("v", { platform: "linux", rm, makeWritable }),
    { code: "EPERM" },
  );
  assert.deepEqual(
    calls.map(([name]) => name),
    ["rm"],
  );
});

test("clearReadOnly makes every file in a tree writable", () => {
  const box = makeSandbox();
  try {
    const file = join(box.mkdir("v", "sub"), "f.txt");
    writeFileSync(file, "x");
    chmodSync(file, 0o444);
    clearReadOnly(box.path("v"));
    writeFileSync(file, "y");
  } finally {
    box.cleanup();
  }
});

const inline = (dir, fn) => fn();

function linkFs(overrides = {}) {
  const { calls, record, sleep } = recorder();
  return {
    calls,
    sleep,
    fs: {
      symlinkSync: record("symlink"),
      renameSync: record("rename"),
      rmSync: record("rm"),
      ...overrides,
    },
    record,
  };
}

test("a failing symlink raises SYMLINK_UNAVAILABLE before anything is written", () => {
  const { calls, record, sleep } = linkFs();
  const fs = {
    symlinkSync: record("symlink", failingTimes(99, "EPERM")),
    renameSync: record("rename"),
    rmSync: record("rm"),
  };
  for (const platform of ["win32", "linux"]) {
    calls.length = 0;
    assert.throws(
      () => flipCurrent("/e", "v1", { platform, fs, sleep, lock: inline }),
      (error) =>
        error instanceof EngineCurrentError &&
        error.code === "SYMLINK_UNAVAILABLE" &&
        /--engine/.test(error.message) &&
        !/--copy/.test(error.message),
    );
    assert.deepEqual(
      calls.map(([name]) => name),
      ["symlink"],
    );
  }
});

test("makeLink maps permission failures and passes other errors through", () => {
  assert.throws(
    () => makeLink("t", "p", { symlink: failingTimes(1, "EPERM") }),
    { code: "SYMLINK_UNAVAILABLE" },
  );
  assert.throws(
    () => makeLink("t", "p", { symlink: failingTimes(1, "EEXIST") }),
    {
      code: "EEXIST",
    },
  );
});

for (const [label, hint, expected] of [
  ["without a hint", undefined, /links are not available\.$/],
  [
    "with the caller's hint",
    "Do this.",
    /links are not available\. Do this\.$/,
  ],
]) {
  test(`makeLink words the permission failure ${label}`, () => {
    assert.throws(
      () => makeLink("t", "p", { symlink: failingTimes(1, "EPERM"), hint }),
      { code: "SYMLINK_UNAVAILABLE", message: expected },
    );
  });
}

test("win32 flips by creating a junction, moving the old one aside and removing it", () => {
  const { calls, fs, sleep } = linkFs();
  flipCurrent("/e", "v2", { platform: "win32", fs, sleep, lock: inline });
  const names = calls.map(([name]) => name);
  assert.deepEqual(names, ["symlink", "rename", "rename", "rm"]);
  const [symlink, aside, install, remove] = calls;
  assert.equal(symlink[1], join("/e", "versions", "v2"));
  assert.equal(symlink[3], "junction");
  assert.equal(aside[1], join("/e", "current"));
  assert.equal(install[1], symlink[2]);
  assert.equal(install[2], join("/e", "current"));
  assert.equal(remove[1], aside[2]);
});

test("a win32 flip puts the old junction back when the install rename fails", () => {
  const { calls, fs, sleep } = linkFs();
  let renames = 0;
  fs.renameSync = (...args) => {
    calls.push(["rename", ...args]);
    renames += 1;
    if (renames === 2) throw failure("EXDEV");
  };
  assert.throws(
    () =>
      flipCurrent("/e", "v2", { platform: "win32", fs, sleep, lock: inline }),
    {
      code: "EXDEV",
    },
  );
  const restore = calls.filter(([name]) => name === "rename").at(-1);
  assert.equal(restore[2], join("/e", "current"));
});

test("a win32 flip with no current junction yet just installs the new one", () => {
  const { calls, fs, sleep } = linkFs();
  let renames = 0;
  fs.renameSync = (...args) => {
    calls.push(["rename", ...args]);
    renames += 1;
    if (renames === 1) throw failure("ENOENT");
  };
  flipCurrent("/e", "v2", { platform: "win32", fs, sleep, lock: inline });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["symlink", "rename", "rename"],
  );
});

test("posix flips with a relative symlink and one rename", () => {
  const { calls, fs, sleep } = linkFs();
  flipCurrent("/e", "v2", { platform: "linux", fs, sleep, lock: inline });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["symlink", "rename"],
  );
  assert.equal(calls[0][1], "versions/v2");
  assert.equal(calls[0].length, 3);
});

test("a win32 flip retries a busy rename", () => {
  const { calls, fs, sleep } = linkFs();
  fs.renameSync = (...args) => {
    calls.push(["rename", ...args]);
    if (calls.filter(([name]) => name === "rename").length <= 2) {
      throw failure("EBUSY");
    }
  };
  flipCurrent("/e", "v2", { platform: "win32", fs, sleep, lock: inline });
  assert.equal(calls.filter(([name]) => name === "rename").length, 4);
});

for (const [platform, target, id] of [
  ["linux", "versions/abc", "abc"],
  ["win32", "C:\\e\\versions\\abc", "abc"],
  ["win32", "\\\\?\\C:\\e\\versions\\abc\\", "abc"],
]) {
  test(`currentId reads ${target} on ${platform}`, () => {
    const fs = { readlinkSync: () => target };
    assert.equal(currentId("/e", { platform, fs }), id);
  });
}

test("currentId is null when there is no current pointer", () => {
  const { sleep } = recorder();
  const fs = { readlinkSync: failingTimes(Number.POSITIVE_INFINITY, "ENOENT") };
  assert.equal(currentId("/e", { platform: "linux", fs, sleep }), null);
  assert.equal(currentId("/e", { platform: "win32", fs, sleep }), null);
});

test("win32 readers retry a missing pointer for about 1.5 s, longer than a switch can take", () => {
  const { sleeps, sleep } = recorder();
  const fs = {
    readlinkSync: failingTimes(3, "ENOENT", () => "C:\\e\\versions\\abc"),
  };
  assert.equal(
    readCurrentTarget("C:\\e", { platform: "win32", fs, sleep }),
    "C:\\e\\versions\\abc",
  );
  assert.equal(sleeps.length, 3);
});

test("pointsAt compares the relative link on posix and the junction path ignoring case on win32", () => {
  const posix = {
    platform: "linux",
    fs: { readlinkSync: () => "versions/abc" },
  };
  assert.equal(pointsAt("/e", "abc", posix), true);
  assert.equal(pointsAt("/e", "abd", posix), false);
  const win = (target) => ({
    platform: "win32",
    fs: { readlinkSync: () => target },
  });
  assert.equal(
    pointsAt("C:/e", "abc", win("\\\\?\\c:\\E\\versions\\abc\\")),
    true,
  );
  assert.equal(pointsAt("C:/e", "abc", win("C:\\other\\versions\\abc")), false);
});

test("recoverCurrent renames the newest leftover back when current is missing", () => {
  const { calls, record, sleep } = recorder();
  const fs = {
    lstatSync: (path) => {
      if (path === join("/e", "current")) return undefined;
      return { mtimeMs: path.endsWith("new") ? 2 : 1 };
    },
    readdirSync: () => [".current-old-1-old", ".current-old-2-new", "versions"],
    renameSync: record("rename"),
  };
  assert.equal(recoverCurrent("/e", { platform: "win32", fs, sleep }), true);
  assert.deepEqual(calls, [
    ["rename", join("/e", ".current-old-2-new"), join("/e", "current")],
  ]);
});

test("recoverCurrent leaves a healthy engine alone", () => {
  const { calls, record } = recorder();
  const fs = {
    lstatSync: () => ({ mtimeMs: 1 }),
    readdirSync: () => [".current-old-1-a"],
    renameSync: record("rename"),
  };
  assert.equal(recoverCurrent("/e", { platform: "win32", fs }), false);
  assert.equal(calls.length, 0);
});

test("a lock file held by a pending delete retries on win32 and fails on linux", () => {
  const box = makeSandbox();
  try {
    const dir = box.mkdir("lock");
    let left = 2;
    const open = (...args) => {
      if (left > 0) {
        left -= 1;
        throw failure("EPERM");
      }
      return realOpen(...args);
    };
    const release = acquireLock(dir, { platform: "win32", open, retryMs: 1 });
    release();
    left = 1;
    assert.throws(() => acquireLock(dir, { platform: "linux", open }), {
      code: "EPERM",
    });
  } finally {
    box.cleanup();
  }
});

test("a lasting permission error on the lock shows in the timeout message", () => {
  const box = makeSandbox();
  try {
    const open = () => {
      throw failure("EACCES");
    };
    assert.throws(
      () =>
        acquireLock(box.mkdir("lock"), {
          platform: "win32",
          open,
          timeoutMs: 50,
          retryMs: 5,
        }),
      { code: "LOCK_TIMEOUT", message: /last error: EACCES/ },
    );
  } finally {
    box.cleanup();
  }
});

test("linkSpecs makes every link a copy on win32", () => {
  const base = {
    workspace: "/w",
    engineRoot: "/e",
    skillNames: ["agency-a"],
    kit: { harnesses: { claude: { enabled: true } } },
  };
  const copies = (platform) =>
    linkSpecs({ ...base, platform }).map((spec) => spec.copy);
  assert.deepEqual(copies("win32"), [true, true, true]);
  assert.deepEqual(copies("linux"), [false, false, false]);
});

for (const [version, problem] of [
  ["22.0.0", null],
  ["24.1.0", null],
  ["20.11.1", "20.11.1"],
  ["18.19.0", "18.19.0"],
]) {
  test(`node ${version} ${problem === null ? "is accepted" : "is refused"}`, () => {
    const result = nodeVersionProblem(version);
    if (problem === null) assert.equal(result, null);
    else assert.match(result, new RegExp(problem.replaceAll(".", "\\.")));
  });
}

const warningCases = [
  ["win32", "D:\\tools\\mca", "C:\\Users\\me", [/outside your user profile/]],
  ["win32", "c:\\users\\ME\\Projects\\.mca", "C:\\Users\\me", []],
  ["linux", "/opt/mca", "/srv/me", []],
  [
    "win32",
    "C:\\Users\\me\\OneDrive - Acme\\Documents\\.mca",
    "C:\\Users\\me",
    [/OneDrive/],
  ],
  ["darwin", "/srv/me/OneDrive/mca", "/srv/me", [/OneDrive/]],
  [
    "win32",
    "D:\\OneDrive\\mca",
    "C:\\Users\\me",
    [/outside your user profile/, /OneDrive/],
  ],
];

for (const [platform, dir, homedir, patterns] of warningCases) {
  test(`engine location on ${platform}: ${dir}`, () => {
    const warnings = engineLocationWarnings(dir, { platform, homedir });
    assert.equal(warnings.length, patterns.length);
    patterns.forEach((pattern, index) =>
      assert.match(warnings[index], pattern),
    );
  });
}

test("the missing-parent message mentions OneDrive only on win32", () => {
  assert.match(
    missingParentHint("C:\\Users\\me\\Documents", "win32"),
    /OneDrive/,
  );
  assert.doesNotMatch(
    missingParentHint("/srv/me/Documents", "linux"),
    /OneDrive/,
  );
  assert.match(missingParentHint("/srv/me/Documents", "linux"), /--engine/);
});

test("the CLI shim runs on a supported Node", () => {
  const shim = fileURLToPath(new URL("../../bin/mca.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [shim, "--help"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
});

function memoryDir(entries = {}) {
  const names = new Map(Object.entries(entries));
  const missing = (path) => failure("ENOENT", path);
  const base = (path) => path.split(/[\\/]/).at(-1);
  return {
    names,
    ops: [],
    fs: {
      symlinkSync: (target, path) => {
        names.set(base(path), target);
      },
      renameSync(from, to) {
        if (!names.has(base(from))) throw missing(from);
        if (names.has(base(to))) throw failure("EPERM", to);
        names.set(base(to), names.get(base(from)));
        names.delete(base(from));
      },
      rmSync: (path) => {
        names.delete(base(path));
      },
    },
  };
}

function serialLock() {
  const state = { held: false, queue: [] };
  const lock = (dir, fn) => {
    if (state.held) {
      state.queue.push(fn);
      return;
    }
    state.held = true;
    try {
      fn();
    } finally {
      state.held = false;
    }
    while (state.queue.length > 0) lock(dir, state.queue.shift());
  };
  return lock;
}

function interleavedFlips(lock) {
  const disk = memoryDir({ current: "v1" });
  let renames = 0;
  const inner = disk.fs.renameSync;
  const fs = {
    ...disk.fs,
    renameSync: (from, to) => {
      renames += 1;
      if (renames === 2) {
        flipCurrent("/e", "v3", {
          platform: "win32",
          fs,
          sleep: () => undefined,
          lock,
        });
      }
      inner(from, to);
    },
  };
  const outcome = { error: null };
  try {
    flipCurrent("/e", "v2", {
      platform: "win32",
      fs,
      sleep: () => undefined,
      lock,
    });
  } catch (error) {
    outcome.error = error.code;
  }
  return { names: [...disk.names.keys()].sort(), ...outcome };
}

test("a win32 flip started inside another one waits its turn and both finish cleanly", () => {
  const result = interleavedFlips(serialLock());
  assert.deepEqual(result, { names: ["current"], error: null });
});

test("without the flip lock two win32 flips trample each other", () => {
  assert.notDeepEqual(interleavedFlips(inline), {
    names: ["current"],
    error: null,
  });
});

test("a win32 flip takes the lock before creating the junction and releases it after the swap", () => {
  const { calls, fs, sleep } = linkFs();
  const lock = (dir, fn) => {
    calls.push(["lock-in", dir]);
    fn();
    calls.push(["lock-out"]);
  };
  flipCurrent("/e", "v2", { platform: "win32", fs, sleep, lock });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["lock-in", "symlink", "rename", "rename", "rm", "lock-out"],
  );
});

test("a posix flip never takes the flip lock", () => {
  const { fs, sleep } = linkFs();
  const lock = () => assert.fail("lock taken");
  flipCurrent("/e", "v2", { platform: "linux", fs, sleep, lock });
});

test("recoverCurrent still repairs a leftover aside link after a crashed flip", () => {
  const disk = memoryDir({ ".current-old-1-ab": "v1" });
  const fs = {
    ...disk.fs,
    lstatSync: (path) =>
      disk.names.has(path.split(/[\\/]/).at(-1)) ? { mtimeMs: 1 } : undefined,
    readdirSync: () => [...disk.names.keys()],
  };
  assert.equal(
    recoverCurrent("/e", { platform: "win32", fs, sleep: () => undefined }),
    true,
  );
  assert.deepEqual([...disk.names.keys()], ["current"]);
});

const NOW_STEP_MS = 100;

for (const [label, content] of [
  ["no lock file", null],
  [
    "a stale lock file",
    JSON.stringify({ pid: 1, host: "elsewhere", token: "t", createdAt: 0 }),
  ],
]) {
  test(`acquireLock reaches its deadline when open keeps failing with ${label}`, () => {
    const box = makeSandbox();
    try {
      const dir = box.mkdir("lock");
      let clock = 1_000_000;
      const now = () => {
        clock += NOW_STEP_MS;
        return clock;
      };
      const open = () => {
        if (content !== null) writeFileSync(join(dir, ".lock"), content);
        throw failure("EEXIST");
      };
      assert.throws(
        () => acquireLock(dir, { open, now, timeoutMs: 1000, retryMs: 1 }),
        { code: "LOCK_TIMEOUT" },
      );
    } finally {
      box.cleanup();
    }
  });
}
