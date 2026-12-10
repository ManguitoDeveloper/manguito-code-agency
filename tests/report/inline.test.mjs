import { test } from "node:test";
import assert from "node:assert/strict";
import { linkSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { runReportCommand } from "../../payload/core/lib/report/cli.mjs";
import { inlineEmbeds } from "../../payload/core/lib/report/embed.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";
import {
  PNG_URI,
  REPORTS,
  capture,
  makeReportWorkspace,
  page,
  roundsPage,
  writeAt,
} from "./helpers.mjs";

const PNG = Buffer.from(PNG_URI.split(",")[1], "base64");
const PAGE = `${REPORTS}/demo/rounds-1.html`;

const img = (target) => `<img alt="a" src="embed:${target}">`;
const pageOf = (...targets) => page({ body: targets.map(img).join("") });

const run = async (root, args) => {
  const io = capture();
  const code = await runReportCommand(["--workspace", root, ...args], {
    cwd: root,
    ...io,
  });
  return { code, out: io.out.join(""), err: io.err.join("") };
};

const refusals = [
  [
    "an svg",
    "unsupported-type",
    (root) => writeAt(root, "shots/a.svg", "<svg></svg>"),
    "shots/a.svg",
  ],
  ["a missing file", "missing", () => {}, "shots/none.png"],
  [
    "a path outside the workspace",
    "outside-workspace",
    () => {},
    "../a.png",
    "../a.png",
  ],
  [
    "a symlink",
    "symlink",
    (root) => {
      const outside = makeTempDir("mca-inline-out-");
      writeAt(outside, "a.png", PNG);
      symlinkSync(join(outside, "a.png"), join(root, "shots", "a.png"));
    },
    "shots/a.png",
  ],
  [
    "a hard link",
    "hard-link",
    (root) => {
      const full = writeAt(root, "shots/a.png", PNG);
      linkSync(full, join(root, "shots", "b.png"));
    },
    "shots/a.png",
  ],
];

for (const [name, rule, setup, target, rel] of refusals) {
  test(`inline refuses ${name} and writes nothing`, async () => {
    const root = makeReportWorkspace();
    writeAt(root, "shots/ok.png", PNG);
    setup(root);
    const html = pageOf("shots/ok.png", target);
    writeAt(root, PAGE, html);
    const result = await run(root, ["inline", PAGE]);
    assert.equal(result.code, 1);
    assert.equal(result.err, `${rel ?? target}:0 ${rule}\n`);
    assert.equal(readFileSync(join(root, PAGE), "utf8"), html);
  });
}

test("inline outside the reports folder is refused", async () => {
  const root = makeReportWorkspace();
  writeAt(root, "page.html", pageOf("shots/a.png"));
  const result = await run(root, ["inline", "page.html"]);
  assert.equal(result.code, 1);
  assert.equal(result.err, "page.html:0 outside-reports\n");
});

test("inline with no placeholder changes nothing", async () => {
  const root = makeReportWorkspace();
  const html = page({ body: "<p>x</p>" });
  writeAt(root, PAGE, html);
  const result = await run(root, ["inline", PAGE]);
  assert.equal(result.code, 0);
  assert.equal(readFileSync(join(root, PAGE), "utf8"), html);
});

test("placeholders, inline, check: a rounds page passes", async () => {
  const root = makeReportWorkspace();
  writeAt(root, "shots/a.png", PNG);
  writeAt(root, "shots/b.png", PNG);
  writeAt(
    root,
    `${REPORTS}/demo/rounds-1-home.html`,
    page({ body: "<p>x</p>" }),
  );
  const placeholders = roundsPage({
    uris: ["embed:shots/a.png", "embed:shots/b.png"],
  });
  writeAt(root, PAGE, placeholders);
  const before = await run(root, ["check", PAGE]);
  assert.equal(before.code, 1);
  assert.match(before.err, /external-resource/);
  const inlined = await run(root, ["inline", PAGE]);
  assert.equal(inlined.code, 0, inlined.err);
  assert.equal(inlined.out, `inlined 4 placeholder(s) in ${PAGE}\n`);
  const html = readFileSync(join(root, PAGE), "utf8");
  assert.ok(!html.includes("embed:"));
  assert.equal(html.split(PNG_URI).length - 1, 4);
  const after = await run(root, ["check", PAGE]);
  assert.equal(after.code, 0, after.err);
});

const FAT = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(1_900_000)]);

test("inline counts placeholders and reads one file for every spelling of its path", async () => {
  const root = makeReportWorkspace();
  writeAt(root, "shots/a.png", PNG);
  writeAt(
    root,
    PAGE,
    pageOf("shots/a.png", "./shots/a.png", "x/../shots/a.png"),
  );
  const result = await run(root, ["inline", PAGE]);
  assert.equal(result.code, 0, result.err);
  assert.equal(result.out, `inlined 3 placeholder(s) in ${PAGE}\n`);
  assert.equal(
    readFileSync(join(root, PAGE), "utf8").split(PNG_URI).length - 1,
    3,
  );
});

test("inline stops once the images alone pass the page limit", async () => {
  const root = makeReportWorkspace();
  const targets = ["shots/a.png", "shots/b.png", "shots/c.png", "shots/d.png"];
  for (const target of targets) writeAt(root, target, FAT);
  const html = pageOf(...targets);
  writeAt(root, PAGE, html);
  const result = await run(root, ["inline", PAGE]);
  assert.equal(result.code, 1);
  assert.equal(result.err, `${PAGE}:0 too-large\n`);
  assert.equal(readFileSync(join(root, PAGE), "utf8"), html);
});

test("inline refuses a page over the limit before reading it", async () => {
  const root = makeReportWorkspace();
  writeAt(root, "shots/a.png", PNG);
  writeAt(root, PAGE, `${pageOf("shots/a.png")}${" ".repeat(5 * 1024 * 1024)}`);
  const result = await run(root, ["inline", PAGE]);
  assert.equal(result.code, 1);
  assert.equal(result.err, `${PAGE}:0 too-large\n`);
});

test("inline removes its temp file when the rename fails", () => {
  const root = makeReportWorkspace();
  writeAt(root, "shots/a.png", PNG);
  const html = pageOf("shots/a.png");
  writeAt(root, PAGE, html);
  assert.throws(
    () =>
      inlineEmbeds(
        { workspace: root, cwd: root, target: PAGE },
        {
          rename: () => {
            throw new Error("rename failed");
          },
        },
      ),
    /rename failed/,
  );
  assert.deepEqual(readdirSync(join(root, REPORTS, "demo")), ["rounds-1.html"]);
  assert.equal(readFileSync(join(root, PAGE), "utf8"), html);
});
