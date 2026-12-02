import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { currentVersion, versionFolders } from "../../src/installer/engine.mjs";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { posixOnly, escapeRegExp } from "../helpers/platform.mjs";

let world;

beforeEach(async () => {
  world = makeWorld();
  await world.mca(["init", "--yes", "--no-third-party"]);
});

afterEach(() => {
  chmodSync(world.engine, 0o700);
  world.cleanup();
});

function statusOf(out, id) {
  const line = out.split("\n").find((l) => l.slice(5).startsWith(`${id}:`));
  return { status: line?.slice(0, 4).trim(), line };
}

async function doctor(extra = []) {
  const result = await world.mca(["doctor", ...extra]);
  return { ...result, check: (id) => statusOf(result.out, id) };
}

test("a fresh install is healthy", async () => {
  const result = await doctor();
  assert.equal(result.code, 0, result.out);
  assert.doesNotMatch(result.out, /^FAIL/m);
  for (const id of [
    "engine",
    "engine-permissions",
    "engine-drift",
    "links",
    "git",
    "budget",
    "claude-import",
    "auto-memory",
    "connectors",
    "registry",
    "workspace-version",
  ]) {
    assert.equal(result.check(id).status, "OK", id);
  }
  assert.match(result.out, /harnesses: claude: /);
});

test("status summarizes engine, version, harnesses, connectors, links and skills", async () => {
  const result = await world.mca(["status"]);
  assert.equal(result.code, 0);
  assert.match(result.out, new RegExp(`Engine: ${escapeRegExp(world.engine)}`));
  assert.match(result.out, /\(up to date\)/);
  assert.match(result.out, /Harnesses enabled: claude, antigravity/);
  assert.match(result.out, /Connectors: chrome-devtools: off/);
  assert.match(result.out, /Links and copies: 27/);
  assert.match(result.out, /Third-party skills: none/);
  assert.match(result.out, /Registered: yes/);
});

test("hand edits inside the engine are reported as drift", async () => {
  const id = currentVersion(world.engine);
  const file = join(
    world.engine,
    "versions",
    id,
    "payload",
    "core",
    "rules",
    "git.md",
  );
  chmodSync(file, 0o644);
  writeFileSync(file, "tampered");
  chmodSync(file, 0o444);
  const result = await doctor();
  assert.equal(result.code, 1);
  assert.equal(result.check("engine-drift").status, "FAIL");
  assert.match(result.out, /modified payload\/core\/rules\/git\.md/);
});

test("a missing link is reported", async () => {
  rmSync(join(world.ws, ".claude", "skills", "agency-plan"), {
    recursive: true,
  });
  const result = await doctor();
  assert.equal(result.code, 1);
  assert.match(
    result.check("links").line,
    /\.claude\/skills\/agency-plan \((?:broken or )?missing\)/,
  );
});

test("a workspace that became a git work tree fails", async () => {
  world.box.mkdir("ws", ".git");
  const result = await doctor(["--workspace", world.ws]);
  assert.equal(result.code, 1);
  assert.equal(result.check("git").status, "FAIL");
});

test("auto-memory switched on in settings is flagged", async () => {
  const settings = world.json(".claude/settings.json");
  settings.autoMemoryEnabled = true;
  world.box.write("ws/.claude/settings.json", JSON.stringify(settings));
  const result = await doctor();
  assert.equal(result.check("auto-memory").status, "WARN");
});

test("a workspace behind the engine is flagged", async () => {
  const lock = world.lock();
  lock.engineVersion = "0.0.1";
  world.box.write("ws/.agents/kit.lock.json", JSON.stringify(lock));
  const result = await doctor();
  assert.equal(result.check("workspace-version").status, "WARN");
  assert.match(result.out, /run mca upgrade/);
});

test("a block over the budget fails", async () => {
  const kit = world.json(".agents/kit.json");
  kit.budget = { alwaysOnBytes: 100, hardCeilingBytes: 20000 };
  world.box.write("ws/.agents/kit.json", JSON.stringify(kit));
  const result = await doctor();
  assert.equal(result.code, 1);
  assert.match(result.check("budget").line, /over 100/);
});

test("AGENTS.md plus a large GEMINI.md warns against the 24 KB cap", async () => {
  world.box.write("ws/GEMINI.md", "x".repeat(20000));
  const result = await doctor();
  assert.equal(result.check("gemini-size").status, "WARN");
});

test("a missing @AGENTS.md import fails", async () => {
  world.box.write("ws/CLAUDE.md", "nothing here\n");
  const result = await doctor();
  assert.equal(result.check("claude-import").status, "FAIL");
});

test("a connector enabled in kit.json but not wired is flagged", async () => {
  const kit = world.json(".agents/kit.json");
  kit.connectors[0].enabled = true;
  world.box.write("ws/.agents/kit.json", JSON.stringify(kit));
  const result = await doctor();
  assert.equal(result.check("connectors").status, "WARN");
  assert.match(result.out, /enabled but not wired: chrome-devtools/);
});

test("user-level connectors are reported, never changed", async () => {
  const user = `${JSON.stringify({ mcpServers: { elsewhere: {} } })}\n`;
  world.box.write("home/.claude.json", user);
  const result = await doctor();
  assert.match(result.check("connectors-outside").line, /elsewhere/);
  assert.equal(readFileSync(join(world.home, ".claude.json"), "utf8"), user);
});

test(
  "a group-writable engine is reported with its code",
  posixOnly("mode bits"),
  async () => {
    chmodSync(world.engine, 0o770);
    const result = await doctor();
    assert.equal(result.code, 1);
    assert.match(result.check("engine").line, /ENGINE_WRITABLE/);
  },
);

test("an unregistered workspace is flagged", async () => {
  rmSync(join(world.engine, "workspaces.json"));
  const result = await doctor();
  assert.equal(result.check("registry").status, "WARN");
});

test(
  "engine versions stay private to the user under umask 002 and doctor checks them",
  posixOnly("umask and mode bits"),
  async () => {
    const previous = process.umask(0o002);
    const loose = makeWorld();
    try {
      await loose.mca(["init", "--yes", "--no-third-party"]);
      const folders = versionFolders(loose.engine);
      assert.equal(folders.length, 2);
      for (const folder of folders) {
        assert.equal(statSync(folder).mode & 0o022, 0, folder);
      }
      assert.equal((await loose.mca(["doctor"])).code, 0);
      chmodSync(folders[1], 0o775);
      const broken = await loose.mca(["doctor"]);
      assert.equal(broken.code, 1);
      assert.match(broken.out, /^FAIL engine-permissions:.*ENGINE_WRITABLE/m);
    } finally {
      process.umask(previous);
      chmodSync(loose.engine, 0o700);
      loose.cleanup();
    }
  },
);

test("MCA-63: a fresh install reports its core as the engine's", async () => {
  const result = await doctor();
  assert.equal(result.check("core").status, "OK");
});

test(
  "MCA-57: a linked workspace needs no environment variable for its hooks",
  posixOnly("Windows copies the core, so hooks need MCA_ENGINE_HOME"),
  async () => {
    const result = await doctor();
    assert.equal(result.check("hook-trust").line, undefined);
  },
);

test("MCA-57: a copy-mode workspace on a custom engine warns that hooks run guard-only", async () => {
  await world.mca(["init", "--yes", "--no-third-party", "--copy"]);
  const result = await doctor();
  assert.equal(result.check("hook-trust").status, "WARN");
  assert.match(
    result.check("hook-trust").line,
    /hooks run guard-only here; set MCA_ENGINE_HOME in your harness's environment/,
  );
});

test("MCA-57: init --copy with a non-default engine warns before applying", async () => {
  const result = await world.mca([
    "init",
    "--yes",
    "--no-third-party",
    "--copy",
    "--dry-run",
  ]);
  assert.match(result.out, /Warning: copy mode with a non-default engine/);
});
