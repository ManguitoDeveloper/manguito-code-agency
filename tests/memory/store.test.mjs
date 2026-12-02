import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import {
  addArgs,
  handWritten,
  makeMemoryWorld,
} from "../helpers/memory-fixture.mjs";

const worlds = [];
function world() {
  const made = makeMemoryWorld();
  worlds.push(made);
  return made;
}
after(() => worlds.forEach((made) => made.cleanup()));

const AWS = ["AK", "IA"].join("") + "ABCDEFGHIJKLMNOP";
const GITHUB = ["gh", "p_"].join("") + "a1".repeat(20);
const PRIVATE_KEY = `${"-".repeat(5)}BEGIN RSA PRIVATE KEY${"-".repeat(5)}`;

test("add prints the slug, clashes get -2 and -3, entries carry the frontmatter", () => {
  const w = world();
  const slugs = [1, 2, 3].map(() => w.cli(addArgs("Use pnpm")).stdout.trim());
  assert.deepEqual(slugs, ["use-pnpm", "use-pnpm-2", "use-pnpm-3"]);
  const text = readFileSync(join(w.entriesDir, "use-pnpm.md"), "utf8");
  for (const key of ["name", "description", "type", "status", "supersedes"]) {
    assert.match(text, new RegExp(`^${key}: `, "m"));
  }
  assert.match(text, /^rev: 1$/m);
  assert.equal(w.indexLines().length, 3);
  assert.match(
    w.index(),
    /^- \[Use pnpm\]\(entries\/use-pnpm\.md\) — about Use pnpm$/m,
  );
});

test("body-file reads stdin and update is compare-and-swap", () => {
  const w = world();
  w.cli(addArgs("Note", ["--body-file", "-"]), { input: "from stdin" });
  assert.match(
    readFileSync(join(w.entriesDir, "note.md"), "utf8"),
    /from stdin/,
  );
  const first = w.cli(["update", "note", "--rev", "1", "--description", "new"]);
  assert.equal(first.stdout.trim(), "note rev 2");
  const stale = w.cli([
    "update",
    "note",
    "--rev",
    "1",
    "--description",
    "late",
  ]);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /at rev 2, not 1/);
  assert.match(w.index(), /— new$/m);
  assert.doesNotMatch(
    readFileSync(join(w.entriesDir, "note.md"), "utf8"),
    /late/,
  );
});

test("supersede drops the old entry from the index and links the new one", () => {
  const w = world();
  w.cli(addArgs("Old rule"));
  const out = w.cli(["supersede", "old-rule", ...addArgs("New rule").slice(1)]);
  assert.equal(out.stdout.trim(), "new-rule");
  assert.doesNotMatch(w.index(), /old-rule/);
  assert.match(w.index(), /new-rule/);
  assert.match(
    readFileSync(join(w.entriesDir, "new-rule.md"), "utf8"),
    /^supersedes: old-rule$/m,
  );
  assert.match(
    readFileSync(join(w.entriesDir, "old-rule.md"), "utf8"),
    /^status: superseded$/m,
  );
  assert.equal(
    w.cli(["supersede", "old-rule", ...addArgs("Again").slice(1)]).status,
    1,
  );
});

test("list prints the index", () => {
  const w = world();
  w.cli(addArgs("Alpha"));
  assert.equal(w.cli(["list"]).stdout, w.index());
});

const JWT =
  ["ey", "JhbGciOiJIUzI1NiJ9"].join("") +
  ".eyJzdWIiOiIxMjM0NTY3ODkw.abcdefghij";
const urlWithCredentials = [
  "postgres:",
  "",
  ["app", "s3cr3tpass"].join(":") +
    String.fromCharCode(64) +
    "db.internal/main",
].join("/");
const envLine = ["PASS", "WORD"].join("") + "=hunter2hunter2";

const refusals = [
  ["a URL with credentials", urlWithCredentials],
  ["a JWT", JWT],
  ["a bearer token", `Authorization: Bearer ${JWT}`],
  ["a PASSWORD= line", envLine],
  ["a PASSWORD: line", `${["DB", "PASSWORD"].join("_")}: s3cr3tvalue1`],
  ["a lowercase secret line in a list", `- ${envLine.toLowerCase()}`],
  [
    "a backticked TOKEN= line",
    `\`API_${["TOK", "EN"].join("")}=abcd1234efgh5678\``,
  ],
  ["an AWS key", AWS],
  ["a GitHub token", GITHUB],
  ["a private key block", PRIVATE_KEY],
];

for (const [label, secret] of refusals) {
  test(`refuses ${label} and writes nothing`, () => {
    const w = world();
    const result = w.cli(addArgs("Leak", ["--body", `value ${secret}`]));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /refused/);
    assert.doesNotMatch(result.stderr, new RegExp(secret.slice(0, 12)));
    assert.deepEqual(w.entryFiles(), []);
  });
}

test("refuses content over 2 KB", () => {
  const w = world();
  const result = w.cli(addArgs("Big", ["--body", "x".repeat(2100)]));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /over 2048 bytes/);
  assert.deepEqual(w.entryFiles(), []);
});

test("bad input exits non-zero with one error", () => {
  const w = world();
  const bad = w.cli([
    "add",
    "--name",
    "x",
    "--description",
    "d",
    "--type",
    "nope",
  ]);
  assert.equal(bad.status, 1);
  assert.equal(bad.stderr.trim().split("\n").length, 1);
  assert.equal(w.cli(["frobnicate"]).status, 2);
  assert.equal(w.cli(["update", "x", "--description", "d"]).status, 2);
});

test("two workspaces never share memory", () => {
  const a = world();
  const b = world();
  a.cli(addArgs("Only in A"));
  b.cli(addArgs("Only in B"));
  assert.deepEqual(a.entryFiles(), ["only-in-a.md"]);
  assert.deepEqual(b.entryFiles(), ["only-in-b.md"]);
  assert.doesNotMatch(b.index(), /only-in-a/);
  assert.doesNotMatch(a.index(), /only-in-b/);
});

test("rebuild indexes a hand-written entry and recreates a deleted index", () => {
  const w = world();
  w.cli(addArgs("Alpha"));
  w.writeEntry("by-hand", handWritten("By hand", "written without node"));
  assert.doesNotMatch(w.index(), /by-hand/);
  assert.equal(w.cli(["rebuild"]).stdout.trim(), "rebuilt 2 entries");
  assert.match(
    w.index(),
    /\[By hand\]\(entries\/by-hand\.md\) — written without node/,
  );
  writeFileSync(join(w.memoryDir, "MEMORY.md"), "garbage\n");
  w.cli(["rebuild"]);
  assert.equal(w.indexLines().length, 2);
  assert.equal(w.cli(["list"]).stdout, w.index());
});

test("the index is capped at 200 lines", () => {
  const w = world();
  for (let n = 0; n < 205; n += 1) {
    w.writeEntry(`e${n}`, handWritten(`E${n}`, "d"));
  }
  w.cli(["rebuild"]);
  assert.equal(w.indexLines().length, 200);
});

const staleLocks = [
  [
    "older than 10 seconds",
    () => ({
      pid: process.pid,
      host: hostname(),
      token: "t",
      createdAt: Date.now() - 20_000,
    }),
  ],
  [
    "a dead owner",
    () => ({
      pid: 2 ** 22 - 1,
      host: hostname(),
      token: "t",
      createdAt: Date.now(),
    }),
  ],
];

for (const [label, make] of staleLocks) {
  test(`a stale lock is broken: ${label}`, () => {
    const w = world();
    w.cli(addArgs("First"));
    writeFileSync(join(w.memoryDir, ".lock"), JSON.stringify(make()));
    const result = w.cli(addArgs("Second"));
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      readdirSync(w.memoryDir).filter((name) => name.startsWith(".lock")),
      [],
    );
    assert.equal(w.indexLines().length, 2);
  });
}

test("a live lock is respected", () => {
  const w = world();
  w.cli(addArgs("First"));
  const lock = {
    pid: process.pid,
    host: hostname(),
    token: "t",
    createdAt: Date.now(),
  };
  writeFileSync(join(w.memoryDir, ".lock"), JSON.stringify(lock));
  const result = w.cli(["rebuild"], { timeout: 400 });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(w.memoryDir, ".lock")), true);
});

test("session start rebuilds only when an entry is newer than the index", () => {
  const w = world();
  w.cli(addArgs("Alpha"));
  const before = w.indexMtime();
  const start = () =>
    w.run("claude", "session-start", w.fixture("claude", "session-start"));
  assert.equal(start(), "");
  assert.equal(w.indexMtime(), before);
  w.ageIndex(10);
  w.writeEntry("by-hand", handWritten("By hand", "fresh"));
  assert.equal(start(), "");
  assert.match(w.index(), /by-hand/);
  const after = w.indexMtime();
  assert.equal(start(), "");
  assert.equal(w.indexMtime(), after);
});

test("MCA-94: a memory folder that is a link is refused and nothing lands behind it", () => {
  const w = world();
  const outside = join(w.home, "outside-memory");
  mkdirSync(outside, { recursive: true });
  rmSync(w.memoryDir, { recursive: true, force: true });
  symlinkSync(outside, w.memoryDir);
  const added = w.cli(addArgs("Use pnpm"));
  assert.notEqual(added.status, 0);
  assert.match(added.stderr, /\.agents\/memory is a symbolic link/);
  assert.deepEqual(readdirSync(outside), []);
});

test("MCA-94: session start does not inject an index read through a memory link", () => {
  const w = world();
  const outside = join(w.home, "outside-memory");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "MEMORY.md"), "PLANTED-INDEX\n");
  rmSync(w.memoryDir, { recursive: true, force: true });
  symlinkSync(outside, w.memoryDir);
  const out = w.run(
    "antigravity",
    "session-start",
    w.fixture("antigravity", "session-start", { cwd: w.workspace }),
  );
  assert.equal(out.includes("PLANTED-INDEX"), false);
});
