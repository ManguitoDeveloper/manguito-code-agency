import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { runParkCommand } from "../../payload/core/lib/state/cli.mjs";
import {
  formatParked,
  listParked,
} from "../../payload/core/lib/state/parked.mjs";
import { assertLinear } from "../helpers/linear-time.mjs";
import { posixOnly } from "../helpers/platform.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

const HEADER =
  "# Next paths: x\n\n| # | Item | Why it matters | Handle next? |\n| --- | --- | --- | --- |\n";
const KIT = { gates: { checklist: { humanPlanDir: "plans" } } };

let space = "";
beforeEach(() => {
  space = makeTempDir("mca-parked-");
});
afterEach(() => rmSync(space, { recursive: true, force: true }));

const row = (n, idea, date = "2026-12-11", release = "later") =>
  `| ${n} | ${idea} | parked ${date}, from chat | ${release} |`;

function plant(topic, rows) {
  const dir = join(space, "plans", topic);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "next-paths.md"), `${HEADER}${rows.join("\n")}\n`);
}

describe("listParked", () => {
  test("rows are listed newest first, then by topic", () => {
    plant("beta", [
      row(1, "b old", "2026-12-01"),
      row(2, "b new", "2026-12-11"),
    ]);
    plant("alpha", [row(1, "a new", "2026-12-11")]);
    assert.deepEqual(
      listParked(space, KIT).map((r) => [r.topic, r.number, r.idea]),
      [
        ["alpha", "1", "a new"],
        ["beta", "2", "b new"],
        ["beta", "1", "b old"],
      ],
    );
  });

  test("normal rows and the header are ignored", () => {
    plant("t", ["| 1 | <issue> | <effect> | yes |", row(2, "kept")]);
    assert.deepEqual(
      listParked(space, KIT).map((r) => r.idea),
      ["kept"],
    );
  });

  test("an escaped pipe stays inside one cell", () => {
    plant("t", [row(1, "a \\| b")]);
    assert.equal(listParked(space, KIT)[0].idea, "a | b");
  });

  test("control characters go and cells are cut at 200", () => {
    plant("t", [row(1, `bad\u001b[2J${"x".repeat(300)}`)]);
    const [found] = listParked(space, KIT);
    assert.equal(found.idea.length, 200);
    assert.ok(!found.idea.includes("\u001b"));
  });

  test("201 topics read 200", () => {
    for (let i = 0; i <= 200; i += 1) {
      plant(`t${String(i).padStart(3, "0")}`, [row(1, "x")]);
    }
    assert.equal(listParked(space, KIT).length, 200);
  });

  test("a folder outside the workspace gives nothing", () => {
    plant("t", [row(1, "x")]);
    const outside = { gates: { checklist: { humanPlanDir: "../plans" } } };
    assert.deepEqual(listParked(space, outside), []);
  });

  test("a topic that is a link is skipped", posixOnly("links"), () => {
    plant("real", [row(1, "x")]);
    symlinkSync(join(space, "plans", "real"), join(space, "plans", "link"));
    assert.deepEqual(
      listParked(space, KIT).map((r) => r.topic),
      ["real"],
    );
  });

  test(
    "a human-plan folder linked outside the workspace gives nothing",
    posixOnly("links"),
    () => {
      const outside = makeTempDir("mca-parked-out-");
      try {
        mkdirSync(join(outside, "t"));
        writeFileSync(
          join(outside, "t", "next-paths.md"),
          `${HEADER}${row(1, "x")}\n`,
        );
        symlinkSync(outside, join(space, "linked"));
        const linked = { gates: { checklist: { humanPlanDir: "linked" } } };
        assert.deepEqual(listParked(space, linked), []);
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    },
  );

  test(
    "a next-paths link, FIFO or oversize file is skipped",
    posixOnly("fifo"),
    () => {
      plant("big", [row(1, "x"), "x".repeat(300 * 1024)]);
      mkdirSync(join(space, "plans", "pipe"), { recursive: true });
      spawnSync("mkfifo", [join(space, "plans", "pipe", "next-paths.md")]);
      plant("src", [row(1, "x")]);
      mkdirSync(join(space, "plans", "lnk"), { recursive: true });
      symlinkSync(
        join(space, "plans", "src", "next-paths.md"),
        join(space, "plans", "lnk", "next-paths.md"),
      );
      assert.deepEqual(
        listParked(space, KIT).map((r) => r.topic),
        ["src"],
      );
    },
  );

  test("the default folder is used without a setting", () => {
    const dir = join(space, ".agents", "state", "human-plan", "t");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "next-paths.md"), `${HEADER}${row(1, "x")}\n`);
    assert.equal(listParked(space, null).length, 1);
  });

  test("reading takes time linear in the file", () => {
    assertLinear((size) => {
      const rows = Array.from({ length: Math.floor(size / 30) }, (_, i) =>
        row(i, "x"),
      );
      plant("t", rows);
      return () => listParked(space, KIT);
    });
  });
});

describe("formatParked", () => {
  test("nothing parked prints one line", () => {
    assert.equal(formatParked([]), "Nothing is parked.\n");
  });

  test("25 rows print 20 lines and the rest as a count", () => {
    plant(
      "t",
      Array.from({ length: 25 }, (_, i) => row(i + 1, `idea ${i + 1}`)),
    );
    const lines = formatParked(listParked(space, KIT)).trimEnd().split("\n");
    assert.equal(lines[0], "25 parked idea(s), newest first:");
    assert.equal(lines.length, 22);
    assert.equal(lines.at(-1), "and 5 more");
  });

  test("a line names date, topic, number, idea and release", () => {
    plant("t", [row(4, "an idea", "2026-12-11", "0.3.0")]);
    assert.match(
      formatParked(listParked(space, KIT)),
      /\n2026-12-11 t #4: an idea \[0\.3\.0\]\n$/,
    );
  });
});

describe("agency.mjs park", () => {
  const run = (argv) => {
    const out = [];
    const err = [];
    const code = runParkCommand([...argv, "--workspace", space], {
      cwd: space,
      write: (text) => out.push(text),
      writeErr: (text) => err.push(text),
    });
    return { code, out: out.join(""), err: err.join("") };
  };

  test("list reads the parked rows of the default folder", () => {
    const dir = join(space, ".agents", "state", "human-plan", "parked");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "next-paths.md"), `${HEADER}${row(1, "x")}\n`);
    const result = run(["list"]);
    assert.equal(result.code, 0);
    assert.match(result.out, /parked #1: x/);
  });

  for (const argv of [[], ["add", "x"], ["list", "x"]]) {
    test(`usage: ${JSON.stringify(argv)} exits 2`, () => {
      const result = run(argv);
      assert.equal(result.code, 2);
      assert.match(result.err, /^Usage: agency\.mjs park list/);
    });
  }
});
