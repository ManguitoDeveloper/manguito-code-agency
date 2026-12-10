import { test } from "node:test";
import assert from "node:assert/strict";
import { linkSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { runReportCommand } from "../../payload/core/lib/report/cli.mjs";
import {
  embedImage,
  EmbedError,
  MAX_IMAGE_BYTES,
} from "../../payload/core/lib/report/embed.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";
import { capture, makeReportWorkspace, writeAt } from "./helpers.mjs";

const TAIL = Buffer.from("0123456789abcdef");
const bytes = (...head) => Buffer.concat([Buffer.from(head), TAIL]);
const riff = (kind) =>
  Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from(kind)]);

const accepted = [
  [
    "png",
    "a.png",
    bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    "image/png",
  ],
  ["jpeg", "a.jpg", bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg"],
  [
    "gif 89a",
    "a.gif",
    Buffer.concat([Buffer.from("GIF89a"), TAIL]),
    "image/gif",
  ],
  [
    "gif 87a",
    "a.gif",
    Buffer.concat([Buffer.from("GIF87a"), TAIL]),
    "image/gif",
  ],
  ["webp", "a.webp", Buffer.concat([riff("WEBP"), TAIL]), "image/webp"],
  [
    "a webp named .png",
    "a.png",
    Buffer.concat([riff("WEBP"), TAIL]),
    "image/webp",
  ],
  [
    "a jpeg with no extension",
    "capture",
    bytes(0xff, 0xd8, 0xff, 0xe0),
    "image/jpeg",
  ],
];

test("embed prints a data URI typed from the first bytes", async (t) => {
  for (const [name, file, content, type] of accepted) {
    await t.test(name, () => {
      const root = makeReportWorkspace();
      writeAt(root, `shots/${file}`, content);
      const uri = embedImage({
        workspace: root,
        cwd: root,
        target: `shots/${file}`,
      });
      assert.equal(uri, `data:${type};base64,${content.toString("base64")}`);
    });
  }
});

const big = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff]),
  Buffer.alloc(5 * 1024 * 1024),
]);

const jpegOf = (size) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size - 3)]);

const outsideFile = () => {
  const outside = makeTempDir("mca-embed-out-");
  writeAt(outside, "a.png", bytes(0xff, 0xd8, 0xff, 0xe0));
  return outside;
};

const refused = [
  [
    "an svg file",
    "unsupported-type",
    (root) => writeAt(root, "shots/a.svg", '<svg xmlns="x"></svg>'),
    () => "shots/a.svg",
  ],
  [
    "a text file named .png",
    "unsupported-type",
    (root) => writeAt(root, "shots/a.png", "not an image"),
    () => "shots/a.png",
  ],
  [
    "a wav file in a riff container",
    "unsupported-type",
    (root) =>
      writeAt(root, "shots/a.webp", Buffer.concat([riff("WAVE"), TAIL])),
    () => "shots/a.webp",
  ],
  [
    "an empty file",
    "unsupported-type",
    (root) => writeAt(root, "shots/a.png", Buffer.alloc(0)),
    () => "shots/a.png",
  ],
  [
    "a file over 5 MiB",
    "too-large",
    (root) => writeAt(root, "shots/a.jpg", big),
    () => "shots/a.jpg",
  ],
  [
    "a file one byte over the embed cap",
    "too-large",
    (root) => writeAt(root, "shots/a.jpg", jpegOf(MAX_IMAGE_BYTES + 1)),
    () => "shots/a.jpg",
  ],
  [
    "a hard-linked file",
    "hard-link",
    (root) => {
      const full = writeAt(root, "shots/a.png", bytes(0xff, 0xd8, 0xff, 0xe0));
      linkSync(full, join(root, "shots", "b.png"));
    },
    () => "shots/a.png",
  ],
  [
    "a symlinked file",
    "symlink",
    (root) => {
      const outside = outsideFile();
      mkdirSync(join(root, "shots"));
      symlinkSync(join(outside, "a.png"), join(root, "shots", "a.png"));
    },
    () => "shots/a.png",
  ],
  [
    "a file under a symlinked folder",
    "symlink",
    (root) => {
      const outside = outsideFile();
      symlinkSync(outside, join(root, "shots"));
    },
    () => "shots/a.png",
  ],
  [
    "a path outside the workspace",
    "outside-workspace",
    () => {},
    () => join(outsideFile(), "a.png"),
  ],
  [
    "a parent-relative path outside the workspace",
    "outside-workspace",
    () => {},
    () => "../a.png",
  ],
  [
    "a folder",
    "not-a-file",
    (root) => mkdirSync(join(root, "shots")),
    () => "shots",
  ],
  ["a missing file", "missing", () => {}, () => "shots/none.png"],
  [
    "a path with a NUL byte",
    "outside-workspace",
    () => {},
    () => "shots/a\u0000.png",
  ],
];

test("a file at the embed cap still fits the page limit once encoded", () => {
  const root = makeReportWorkspace();
  writeAt(root, "shots/a.jpg", jpegOf(MAX_IMAGE_BYTES));
  const uri = embedImage({ workspace: root, cwd: root, target: "shots/a.jpg" });
  assert.ok(Buffer.byteLength(uri) < 5 * 1024 * 1024);
});

test("embed refuses what it must", async (t) => {
  for (const [name, rule, setup, target] of refused) {
    await t.test(name, () => {
      const root = makeReportWorkspace();
      setup(root);
      assert.throws(
        () => embedImage({ workspace: root, cwd: root, target: target() }),
        (error) => error instanceof EmbedError && error.rule === rule,
      );
    });
  }
});

test("the embed command prints the URI and refusals as path:0 rule", async (t) => {
  const root = makeReportWorkspace();
  writeAt(
    root,
    "shots/a.png",
    bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  );
  writeAt(root, "shots/a.svg", "<svg></svg>");
  const run = async (target) => {
    const io = capture();
    const code = await runReportCommand(
      ["--workspace", root, "embed", target],
      { cwd: root, ...io },
    );
    return { code, out: io.out.join(""), err: io.err.join("") };
  };
  await t.test("an image", async () => {
    const result = await run("shots/a.png");
    assert.equal(result.code, 0);
    assert.match(result.out, /^data:image\/png;base64,[A-Za-z0-9+/=]+\n$/);
  });
  await t.test("an svg", async () => {
    const result = await run("shots/a.svg");
    assert.equal(result.code, 1);
    assert.equal(result.err, "shots/a.svg:0 unsupported-type\n");
    assert.equal(result.out, "");
  });
  await t.test("no target", async () => {
    const io = capture();
    const code = await runReportCommand(["--workspace", root, "embed"], {
      cwd: root,
      ...io,
    });
    assert.equal(code, 2);
  });
});
