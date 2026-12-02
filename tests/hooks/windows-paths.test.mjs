import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  NeedsConfirm,
  canonicalPath,
  wildcardBase,
} from "../../payload/core/lib/hooks/paths.mjs";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";
import { windowsOnly } from "../helpers/platform.mjs";

const canonical = [
  [
    "a trailing dot",
    "C:\\ws\\.claude\\settings.local.json.",
    "C:\\ws\\.claude\\settings.local.json",
  ],
  ["trailing dots and spaces", "C:\\ws\\.mcp.json. . ", "C:\\ws\\.mcp.json"],
  [
    "a dotted folder",
    "C:\\ws\\.agents.\\kit.json",
    "C:\\ws\\.agents\\kit.json",
  ],
  [
    "a spaced folder",
    "C:\\ws\\.agents \\kit.json",
    "C:\\ws\\.agents\\kit.json",
  ],
  [
    "the default stream",
    "C:\\ws\\.agents\\kit.json::$DATA",
    "C:\\ws\\.agents\\kit.json",
  ],
  [
    "a named stream",
    "C:\\ws\\.agents\\kit.json:evil",
    "C:\\ws\\.agents\\kit.json",
  ],
  [
    "a named data stream",
    "C:\\ws\\.agents\\kit.json:evil:$DATA",
    "C:\\ws\\.agents\\kit.json",
  ],
  [
    "a stream on a folder",
    "C:\\ws\\.agents::$INDEX_ALLOCATION\\x",
    "C:\\ws\\.agents\\x",
  ],
  ["forward slashes", "C:/ws/.agents/kit.json.", "C:/ws/.agents/kit.json"],
  ["dot segments", "C:\\ws\\a\\..\\b", "C:\\ws\\a\\..\\b"],
  ["an extended drive path", "\\\\?\\C:\\ws\\kit.json.", "C:\\ws\\kit.json"],
  ["a device drive path", "\\\\.\\C:\\ws\\x", "C:\\ws\\x"],
  ["a remote share", "\\\\server\\share\\x. ", "\\\\server\\share\\x"],
  ["a plain path", "C:\\ws\\notes.txt", "C:\\ws\\notes.txt"],
];

for (const [name, input, expected] of canonical) {
  test(`windows path: ${name}`, () => {
    assert.equal(canonicalPath(input, "win32"), expected);
  });
}

const confirm = [
  ["localhost", "\\\\localhost\\c$\\ws\\x"],
  ["loopback", "\\\\127.0.0.1\\c$\\ws\\x"],
  ["IPv6 loopback", "\\\\[::1]\\c$\\ws"],
  ["an extended localhost share", "\\\\?\\UNC\\localhost\\c$\\ws"],
  ["a physical drive", "\\\\.\\PhysicalDrive0"],
  ["a volume", "\\\\?\\Volume{1234}\\x"],
  ["a forward slash localhost", "//localhost/c$/ws"],
];

for (const [name, input] of confirm) {
  test(`windows path asks: ${name}`, () => {
    assert.throws(() => canonicalPath(input, "win32"), NeedsConfirm);
  });
}

test("windows path rules never touch other systems", () => {
  const input = "/ws/.claude/settings.local.json.";
  assert.equal(canonicalPath(input, "linux"), input);
  assert.equal(canonicalPath(input, "darwin"), input);
});

const wildcards = [
  ["no wildcard", "a/b", "a/b"],
  ["a trailing star", "/a/b/*", "/a/b"],
  ["a bare star", "*", "."],
  ["a star in the first segment", "ws*", "."],
  ["a star in the last folder name", "/srv/d/ws*", "/srv/d"],
  ["a root star", "/*", "/"],
  ["a drive star", "C:\\*", "C:/"],
  ["a class in the middle", "a/[x]/c", "a"],
  ["a question mark", "/a/b?c/d", "/a"],
  ["a double star", "/a/**", "/a"],
  ["backslashes", "C:\\ws\\sub\\*.txt", "C:\\ws\\sub"],
];

for (const [name, input, expected] of wildcards) {
  test(`wildcard base: ${name}`, () => {
    assert.equal(wildcardBase(input), expected);
  });
}

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const { write, powershell, shell } = guardDriver(world);

const aliases = [
  [".claude/settings.local.json."],
  [".claude/settings.local.json "],
  [".claude/settings.local.json::$DATA"],
  [".mcp.json."],
  [".agents/kit.json."],
  [".agents/kit.json::$DATA"],
  [".agents./kit.json"],
];

for (const [rel] of aliases) {
  test(
    `the Write tool cannot reach a kit file through ${JSON.stringify(rel)}`,
    windowsOnly("trailing dots, spaces and streams only alias on Windows"),
    () => {
      assert.equal(write(`${ws}/${rel}`), "deny");
    },
  );
}

const shells = [
  [
    "PowerShell",
    (rel) => powershell(`Set-Content -Path '${rel}' -Value x`, ws),
  ],
  ["Bash", (rel) => shell(`echo x > '${rel}'`, ws)],
];

for (const [name, run] of shells) {
  test(
    `${name} cannot reach a kit file through a trailing dot`,
    windowsOnly("trailing dots only alias on Windows"),
    () => {
      assert.equal(run(".claude/settings.local.json."), "deny");
      assert.equal(run(".agents/kit.json::$DATA"), "deny");
    },
  );
}

test(
  "the Write tool asks about a path that points back at this machine",
  windowsOnly("UNC paths only exist on Windows"),
  () => {
    assert.equal(write("\\\\localhost\\c$\\x\\y.txt"), "ask");
  },
);
