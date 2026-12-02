import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  planSpawn,
  spawnCommand,
  spawnCommandSync,
} from "../../payload/core/lib/spawn-command.mjs";
import { repoRoot } from "../helpers/mca-fixture.mjs";

const ENV = {
  Path: "C:\\bin;C:\\tools",
  PATHEXT: ".COM;.EXE;.BAT;.CMD",
  ComSpec: "C:\\Windows\\System32\\cmd.exe",
};
const PRESENT = [
  "C:\\bin\\pnpm",
  "C:\\bin\\pnpm.CMD",
  "C:\\bin\\pnpm.ps1",
  "C:\\bin\\node.exe",
  "C:\\tools\\build.BAT",
  "C:\\tools\\Hook.Cmd",
];

function win32Plan(program, args) {
  return planSpawn(program, args, {
    platform: "win32",
    env: ENV,
    exists: (path) =>
      PRESENT.some((entry) => entry.toLowerCase() === path.toLowerCase()),
  });
}

const CMD = "C:\\Windows\\System32\\cmd.exe";

const planTable = [
  [
    "an exe is spawned directly",
    "node",
    ["-e", "1"],
    { file: "C:\\bin\\node.EXE", args: ["-e", "1"], verbatim: false },
  ],
  [
    "a cmd shim goes through cmd /d /s /c",
    "pnpm",
    ["test"],
    {
      file: CMD,
      args: ["/d", "/s", "/c", '""C:\\bin\\pnpm.CMD" test"'],
      verbatim: true,
    },
  ],
  [
    "the extensionless script next to the shim is never picked",
    "pnpm",
    [],
    {
      file: CMD,
      args: ["/d", "/s", "/c", '""C:\\bin\\pnpm.CMD""'],
      verbatim: true,
    },
  ],
  [
    "a bat file in a later folder",
    "build",
    ["a"],
    {
      file: CMD,
      args: ["/d", "/s", "/c", '""C:\\tools\\build.BAT" a"'],
      verbatim: true,
    },
  ],
  [
    "an explicit extension is looked up as given",
    "Hook.cmd",
    ["x"],
    {
      file: CMD,
      args: ["/d", "/s", "/c", '""C:\\tools\\Hook.cmd" x"'],
      verbatim: true,
    },
  ],
  [
    "arguments with spaces, empty values and trailing backslashes are quoted",
    "pnpm",
    ["a b", "", "dir\\", "a,b", "(x)"],
    {
      file: CMD,
      args: [
        "/d",
        "/s",
        "/c",
        '""C:\\bin\\pnpm.CMD" "a b" "" dir\\ "a,b" "(x)""',
      ],
      verbatim: true,
    },
  ],
];

for (const [name, program, args, expected] of planTable) {
  test(`spawn plan on Windows: ${name}`, () => {
    const plan = win32Plan(program, args);
    assert.equal(plan.file, expected.file);
    assert.deepEqual(plan.args, expected.args);
    assert.equal(plan.options.windowsHide, true);
    assert.equal(
      plan.options.windowsVerbatimArguments === true,
      expected.verbatim,
    );
  });
}

test("a program that is not on Path is never spawned", () => {
  assert.throws(() => win32Plan("nothing", ["x"]), {
    code: "ENOENT",
    message: "nothing is not on Path",
  });
  assert.throws(
    () =>
      spawnCommand(
        "nothing",
        [],
        { env: ENV },
        {
          platform: "win32",
          exists: () => false,
          spawn: () => assert.fail("spawned"),
        },
      ),
    { code: "ENOENT" },
  );
});

test("a relative Path entry never finds a program", () => {
  const plan = () =>
    planSpawn("pnpm", [], {
      platform: "win32",
      env: { ...ENV, Path: ".;..\\bin" },
      exists: () => true,
    });
  assert.throws(plan, { code: "ENOENT" });
});

const refused = [
  ["percent", "%PATH%"],
  ["bang", "a!b"],
  ["caret", "a^b"],
  ["double quote", 'a"b'],
  ["ampersand", "a&b"],
  ["pipe", "a|b"],
  ["less than", "a<b"],
  ["greater than", "a>b"],
  ["newline", "a\nb"],
  ["carriage return", "a\rb"],
  ["nul", "a\0b"],
];

for (const [name, arg] of refused) {
  test(`a cmd shim refuses an argument with a ${name}`, () => {
    assert.throws(() => win32Plan("pnpm", ["ok", arg]), {
      code: "SPAWN_REFUSED_ARGUMENT",
    });
  });
}

test("an exe takes any argument, because no cmd.exe parses it", () => {
  const plan = win32Plan("node", ["%PATH%", 'a"b', "a&b"]);
  assert.equal(plan.file, "C:\\bin\\node.EXE");
  assert.deepEqual(plan.args, ["%PATH%", 'a"b', "a&b"]);
});

test("a cmd shim path with a risky character is refused", () => {
  const plan = () =>
    planSpawn("pnpm", [], {
      platform: "win32",
      env: { ...ENV, Path: "C:\\b&d" },
      exists: (path) => path === "C:\\b&d\\pnpm.CMD",
    });
  assert.throws(plan, { code: "SPAWN_REFUSED_ARGUMENT" });
});

for (const platform of ["linux", "darwin"]) {
  test(`on ${platform} the program and arguments pass through untouched`, () => {
    const plan = planSpawn("pnpm", ["a&b", "%x"], { platform });
    assert.equal(plan.file, "pnpm");
    assert.deepEqual(plan.args, ["a&b", "%x"]);
    assert.equal(plan.options.windowsHide, true);
    assert.equal(plan.options.windowsVerbatimArguments, undefined);
  });
}

test("spawnCommand hides the window and keeps the caller's options", () => {
  const seen = [];
  const child = {};
  const fake = (file, args, options) => {
    seen.push({ file, args, options });
    return child;
  };
  const got = spawnCommand(
    "tool",
    ["a"],
    { detached: true, stdio: "ignore" },
    { spawn: fake, platform: "linux" },
  );
  assert.equal(got, child);
  assert.deepEqual(seen, [
    {
      file: "tool",
      args: ["a"],
      options: { detached: true, stdio: "ignore", windowsHide: true },
    },
  ]);
});

test("spawnCommandSync runs a real program", () => {
  const run = spawnCommandSync(
    process.execPath,
    ["-e", "process.stdout.write('ok')"],
    { encoding: "utf8" },
  );
  assert.equal(run.stdout, "ok");
});

test("every spawn in the hooks hides the console window", () => {
  const dir = join(repoRoot, "payload", "core", "lib", "hooks");
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
    .map((entry) => join(entry.parentPath, entry.name));
  const raw = files.filter((file) =>
    readFileSync(file, "utf8").includes("node:child_process"),
  );
  for (const file of raw) {
    const text = readFileSync(file, "utf8");
    assert.ok(
      text.includes("windowsHide: true") || text.includes("spawn-command.mjs"),
      file,
    );
  }
});
