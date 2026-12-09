import { test } from "node:test";
import assert from "node:assert/strict";
import { symlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runReportCommand } from "../../payload/core/lib/report/cli.mjs";
import {
  capture,
  fakeSpawn,
  makeReportWorkspace,
  page,
  REPORTS,
  writeAt,
} from "./helpers.mjs";

function run(root, argv, extra = {}) {
  const io = capture();
  const { spawn, calls } = fakeSpawn(extra.spawnOptions);
  const codePromise = runReportCommand(["--workspace", root, ...argv], {
    cwd: root,
    env: extra.env ?? {},
    platform: extra.platform ?? "darwin",
    spawn,
    ...io,
  });
  return codePromise.then((code) => ({
    code,
    out: io.out.join(""),
    err: io.err.join(""),
    calls,
  }));
}

const UNSAFE = new RegExp(`[${String.fromCharCode(27)}\u202a-\u202e]`);

const good = page({ body: "<p>ok</p>" });
const bad = page({ body: "<script>x</script>" });

test("check prints ok for a clean file", async () => {
  const root = makeReportWorkspace();
  writeAt(root, `${REPORTS}/t/plan.html`, good);
  const result = await run(root, ["check", `${REPORTS}/t/plan.html`]);
  assert.equal(result.code, 0);
  assert.match(result.out, /^ok \.agents\/state\/reports\/t\/plan\.html\n$/);
});

test("check on a folder reports the bad part and exits 1", async () => {
  const root = makeReportWorkspace();
  writeAt(root, `${REPORTS}/t/plan.html`, good);
  writeAt(root, `${REPORTS}/t/parts/01-flow.html`, bad);
  const result = await run(root, ["check", `${REPORTS}/t`]);
  assert.equal(result.code, 1);
  assert.match(
    result.err,
    /^\.agents\/state\/reports\/t\/parts\/01-flow\.html:\d+ script$/m,
  );
  assert.doesNotMatch(result.err, /plan\.html/);
  assert.match(result.out, /ok \.agents\/state\/reports\/t\/plan\.html/);
});

test("check on an empty folder fails", async () => {
  const root = makeReportWorkspace();
  mkdirSync(join(root, REPORTS, "t"));
  const result = await run(root, ["check", `${REPORTS}/t`]);
  assert.equal(result.code, 1);
  assert.match(result.err, /no-html-files/);
});

function outsideCases(root) {
  writeAt(root, ".agents/state/plans/p.html", good);
  writeAt(root, "top.html", good);
  writeAt(root, `${REPORTS}/t/plan.html`, good);
  const outside = makeReportWorkspace();
  writeAt(outside, "evil.html", good);
  symlinkSync(
    join(outside, "evil.html"),
    join(root, REPORTS, "t", "link.html"),
  );
  symlinkSync(outside, join(root, REPORTS, "linked-folder"));
  symlinkSync(
    join(root, REPORTS, "t", "plan.html"),
    join(root, REPORTS, "t", "inner.html"),
  );
  writeAt(root, `${REPORTS}/t/notes.txt`, "x");
  writeAt(
    root,
    `${REPORTS}/t/big.html`,
    `${good}${"a".repeat(5 * 1024 * 1024)}`,
  );
  return outside;
}

const refused = [
  ["a plan file", ".agents/state/plans/p.html", "outside-reports"],
  ["a workspace file", "top.html", "outside-reports"],
  ["an absolute path elsewhere", "/etc/hosts", "outside-reports"],
  ["a parent traversal", `${REPORTS}/../plans/p.html`, "outside-reports"],
  ["a traversal out of the workspace", "../x.html", "outside-reports"],
  [
    "a sibling folder with the same prefix",
    `${REPORTS}-other/x.html`,
    "outside-reports",
  ],
  ["a symlink to a file outside", `${REPORTS}/t/link.html`, "symlink"],
  ["a symlink to a file inside", `${REPORTS}/t/inner.html`, "symlink"],
  ["a symlinked folder", `${REPORTS}/linked-folder`, "symlink"],
  [
    "a file below a symlinked folder",
    `${REPORTS}/linked-folder/evil.html`,
    "symlink",
  ],
  ["a non html file", `${REPORTS}/t/notes.txt`, "not-html"],
  ["a file over 5 MB", `${REPORTS}/t/big.html`, "too-large"],
  ["a missing file", `${REPORTS}/t/none.html`, "missing"],
];

test("check and open refuse paths outside the reports folder", async (t) => {
  const root = makeReportWorkspace();
  outsideCases(root);
  for (const command of ["check", "open"]) {
    for (const [name, target, rule] of refused) {
      await t.test(`${command}: ${name}`, async () => {
        const result = await run(root, [command, target]);
        assert.equal(result.code, 1);
        assert.match(result.err, new RegExp(`:0 ${rule}$`, "m"));
        assert.equal(result.calls.length, 0);
        assert.doesNotMatch(result.out, /file:\/\//);
      });
    }
  }
});

test("a symlink inside a checked folder is reported", async () => {
  const root = makeReportWorkspace();
  outsideCases(root);
  const result = await run(root, ["check", `${REPORTS}/t`]);
  assert.equal(result.code, 1);
  assert.match(result.err, /link\.html:0 symlink/);
  assert.match(result.err, /inner\.html:0 symlink/);
  assert.match(result.err, /big\.html:0 too-large/);
});

test("check refuses a symlinked reports folder", async () => {
  const root = makeReportWorkspace();
  const outside = makeReportWorkspace();
  writeAt(outside, "a.html", good);
  const reports = join(root, REPORTS);
  const moved = `${reports}-real`;
  mkdirSync(moved);
  writeFileSync(join(moved, "a.html"), good);
  const { rmSync } = await import("node:fs");
  rmSync(reports, { recursive: true });
  symlinkSync(outside, reports);
  const result = await run(root, ["check", `${REPORTS}/a.html`]);
  assert.equal(result.code, 1);
  assert.match(result.err, /symlink/);
});

const oddNames = [
  ["a space", "my report.html"],
  ["an accent", "informe-\u00e9.html"],
  ["a bidi override", "plan\u202egnp.html"],
  ["an escape", "a\u001b[2Kb.html"],
];

test("report file names keep to letters, digits, dots, dashes and underscores", async (t) => {
  for (const [name, file] of oddNames) {
    await t.test(`${name}: refused by name, shown clean`, async () => {
      const root = makeReportWorkspace();
      writeAt(root, `${REPORTS}/t/${file}`, good);
      const direct = await run(root, ["check", `${REPORTS}/t/${file}`]);
      const folder = await run(root, ["check", `${REPORTS}/t`]);
      for (const result of [direct, folder]) {
        assert.equal(result.code, 1);
        assert.match(result.err, /:0 bad-name$/m);
        assert.doesNotMatch(result.err, UNSAFE);
      }
    });
  }
});

test("output filters control characters from every line it prints", async () => {
  const root = makeReportWorkspace();
  writeAt(root, `${REPORTS}/t/plan.html`, good);
  const result = await run(root, ["check", `${REPORTS}/t\u202e${"\u001b"}[2K`]);
  assert.equal(result.code, 1);
  assert.doesNotMatch(result.err + result.out, UNSAFE);
});
