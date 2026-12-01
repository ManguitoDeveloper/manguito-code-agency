import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  runInSlot,
  slotPath,
} from "../../payload/core/lib/hooks/test-slot.mjs";
import { agencyBin } from "../helpers/hooks-fixture.mjs";

const root = mkdtempSync(join(tmpdir(), "mca-slot-"));
after(() => rmSync(root, { recursive: true, force: true }));

let counter = 0;
function fresh() {
  counter += 1;
  const dir = join(root, `case-${counter}`);
  const workspace = join(dir, "ws");
  mkdirSync(workspace, { recursive: true });
  const env = { ...process.env, AGENCY_HOOKS_DIR: join(dir, "queue") };
  const messages = [];
  return {
    dir,
    workspace,
    env,
    messages,
    lock: slotPath(workspace, env),
    run: (command, options = {}) =>
      runInSlot({
        workspace,
        command,
        env,
        stderr: (text) => messages.push(text),
        ...options,
      }),
  };
}

function node(script) {
  return [process.execPath, "-e", script];
}

function plantLock(path, holder, ageSeconds = 0) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({ token: "planted", command: "other run", ...holder }),
  );
  const then = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(path, then, then);
}

function deadPid() {
  return (
    spawnSync(
      process.execPath,
      ["-e", "process.stdout.write(String(process.pid))"],
      { encoding: "utf8" },
    ).stdout * 1
  );
}

test("the exit code of the command passes through and the slot is released", async () => {
  const s = fresh();
  assert.equal(await s.run(node("process.exit(0)")), 0);
  assert.equal(await s.run(node("process.exit(7)")), 7);
  assert.equal(existsSync(s.lock), false);
});

test("a missing program reports 127", async () => {
  const s = fresh();
  assert.equal(await s.run(["mca-no-such-program-xyz"]), 127);
  assert.match(s.messages.join(""), /cannot run/);
  assert.equal(existsSync(s.lock), false);
});

test("two runs in one workspace never overlap", async () => {
  const s = fresh();
  const log = join(s.dir, "log.txt");
  const script = `const fs = require("node:fs"); fs.appendFileSync(${JSON.stringify(log)}, "start\\n"); setTimeout(() => { fs.appendFileSync(${JSON.stringify(log)}, "end\\n"); }, 300);`;
  const codes = await Promise.all([s.run(node(script)), s.run(node(script))]);
  assert.deepEqual(codes, [0, 0]);
  assert.equal(readFileSync(log, "utf8"), "start\nend\nstart\nend\n");
  assert.match(s.messages.join(""), /waiting for/);
});

test("different workspaces use different slots", () => {
  const a = fresh();
  const b = fresh();
  assert.notEqual(a.lock, b.lock);
});

test("a lock held by a dead pid is broken", async () => {
  const s = fresh();
  plantLock(s.lock, { pid: deadPid() });
  assert.equal(await s.run(node("process.exit(0)"), { timeoutMs: 3000 }), 0);
  assert.deepEqual(s.messages, []);
});

test("a stale lock held by a live pid is broken by age", async () => {
  const s = fresh();
  plantLock(s.lock, { pid: process.pid }, 600);
  assert.equal(
    await s.run(node("process.exit(0)"), { staleMs: 1000, timeoutMs: 3000 }),
    0,
  );
});

test("a fresh lock held by a live pid is respected until the timeout", async () => {
  const s = fresh();
  plantLock(s.lock, { pid: process.pid, command: "long test run" });
  assert.equal(await s.run(node("process.exit(0)"), { timeoutMs: 600 }), 75);
  assert.match(s.messages.join(""), /waiting for long test run/);
  assert.match(s.messages.join(""), /timed out/);
  assert.equal(JSON.parse(readFileSync(s.lock, "utf8")).token, "planted");
});

test("an unreadable lock file is treated as stale only after its age", async () => {
  const s = fresh();
  mkdirSync(join(s.lock, ".."), { recursive: true });
  writeFileSync(s.lock, "{ torn");
  assert.equal(await s.run(node("process.exit(0)"), { timeoutMs: 500 }), 75);
  utimesSync(
    s.lock,
    new Date(Date.now() - 600_000),
    new Date(Date.now() - 600_000),
  );
  assert.equal(await s.run(node("process.exit(0)"), { timeoutMs: 3000 }), 0);
});

test("the cli wraps a command, passes its exit code and rejects a missing command", () => {
  const s = fresh();
  const base = [agencyBin, "test-slot", "--workspace", s.workspace];
  const ran = spawnSync(
    process.execPath,
    [...base, "--", process.execPath, "-e", "process.exit(3)"],
    { encoding: "utf8", env: s.env },
  );
  assert.equal(ran.status, 3);
  const bare = spawnSync(process.execPath, base, {
    encoding: "utf8",
    env: s.env,
  });
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /Usage: agency\.mjs test-slot/);
});
