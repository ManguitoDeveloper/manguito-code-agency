import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSeeYaCommand } from "../../payload/core/lib/state/cli.mjs";
import { listPile, takeEntry } from "../../payload/core/lib/state/see-ya.mjs";
import { posixOnly } from "../helpers/platform.mjs";

let root = "";
let space = "";
let pile = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mca-see-ya-"));
  space = join(root, "ws");
  pile = join(space, ".agents", "state", "see-ya");
  mkdirSync(pile, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function brief(title, next = "do the first thing") {
  return `---\ntitle: ${title}\nsaved: 2026-01-02 09:30\nworkspace: /work/app\nchecklist: /work/app/CHECKLIST.md\nnext: ${next}\n---\n## Goal\nx\n`;
}

function plant(name, text = brief(name)) {
  writeFileSync(join(pile, name), text);
}

function plantThree() {
  plant("2026-01-01-0900-alpha.md", brief("Alpha"));
  plant("2026-01-03-0900-gamma.md", brief("Gamma"));
  plant("2026-01-02-0900-beta.md", brief("Beta"));
}

function run(argv) {
  const out = [];
  const err = [];
  const code = runSeeYaCommand(argv, {
    cwd: root,
    write: (text) => out.push(text),
    writeErr: (text) => err.push(text),
  });
  return { code, out: out.join(""), err: err.join("") };
}

const pileNames = () =>
  readdirSync(pile).filter((name) => name.endsWith(".md"));
const takenNames = () => readdirSync(join(pile, "taken"));

describe("list", () => {
  test("an empty pile prints the empty line", () => {
    assert.deepEqual(run(["list", "--workspace", space]), {
      code: 0,
      out: "The resume pile is empty.\n",
      err: "",
    });
  });

  test("a missing pile folder reads as empty", () => {
    rmSync(join(space, ".agents"), { recursive: true });
    assert.deepEqual(listPile(space), []);
  });

  test("one entry shows the five keys", () => {
    plant("2026-01-02-0930-solo.md");
    assert.deepEqual(listPile(space), [
      {
        name: "2026-01-02-0930-solo.md",
        file: join(pile, "2026-01-02-0930-solo.md"),
        slug: "solo",
        title: "2026-01-02-0930-solo.md",
        saved: "2026-01-02 09:30",
        workspace: "/work/app",
        checklist: "/work/app/CHECKLIST.md",
        next: "do the first thing",
      },
    ]);
  });

  test("three entries print newest first with next and checklist", () => {
    plantThree();
    const { out } = run(["list", "--workspace", space]);
    assert.deepEqual(out.split("\n"), [
      "3 saved chat(s), newest first:",
      "1. Gamma - saved 2026-01-02 09:30, workspace /work/app [gamma]",
      "   next: do the first thing",
      "   checklist: /work/app/CHECKLIST.md",
      "2. Beta - saved 2026-01-02 09:30, workspace /work/app [beta]",
      "   next: do the first thing",
      "   checklist: /work/app/CHECKLIST.md",
      "3. Alpha - saved 2026-01-02 09:30, workspace /work/app [alpha]",
      "   next: do the first thing",
      "   checklist: /work/app/CHECKLIST.md",
      "",
    ]);
  });

  test("a brief without frontmatter falls back to its slug", () => {
    plant("2026-01-02-0930-bare.md", "no keys here\n");
    assert.equal(listPile(space)[0].title, "bare");
  });

  test("control characters never reach the output", () => {
    plant("2026-01-02-0930-ctl.md", brief("Bad\u001b[2Jtitle"));
    assert.equal(listPile(space)[0].title, "Bad[2Jtitle");
  });

  test("other files and the taken folder are not entries", () => {
    plant("notes.txt");
    mkdirSync(join(pile, "taken.md"));
    mkdirSync(join(pile, "taken"));
    assert.deepEqual(listPile(space), []);
  });

  test("a symlinked entry is skipped", posixOnly("links"), () => {
    writeFileSync(join(root, "outside.md"), brief("Outside"));
    symlinkSync(join(root, "outside.md"), join(pile, "2026-01-02-0930-x.md"));
    assert.deepEqual(listPile(space), []);
  });

  test("a symlinked pile folder reads as empty", posixOnly("links"), () => {
    rmSync(pile, { recursive: true });
    mkdirSync(join(root, "elsewhere"));
    writeFileSync(join(root, "elsewhere", "2026-01-02-0930-x.md"), brief("X"));
    symlinkSync(join(root, "elsewhere"), pile);
    assert.deepEqual(listPile(space), []);
  });

  test("a FIFO named like an entry is skipped", posixOnly("fifo"), () => {
    spawnSync("mkfifo", [join(pile, "x.md")]);
    assert.deepEqual(listPile(space), []);
  });
});

describe("handoff briefs", () => {
  const handoff = () => {
    mkdirSync(join(pile, "handoff"));
    writeFileSync(join(pile, "handoff", "2026-12-11-0900-x.md"), brief("X"));
  };

  test("a handoff brief is never listed", () => {
    handoff();
    assert.deepEqual(listPile(space), []);
    assert.equal(
      run(["list", "--workspace", space]).out,
      "The resume pile is empty.\n",
    );
  });

  for (const pick of ["x", "1", "2026-12-11-0900-x.md", "handoff/x"]) {
    test(`take ${pick} refuses with only a handoff brief`, () => {
      handoff();
      assert.equal(run(["take", pick, "--workspace", space]).code, 1);
      assert.equal(takeEntry(space, pick), null);
      assert.equal(
        existsSync(join(pile, "handoff", "2026-12-11-0900-x.md")),
        true,
      );
    });
  }

  test("a pile entry is still listed beside a handoff folder", () => {
    handoff();
    plant("2026-01-02-0930-solo.md");
    assert.equal(listPile(space).length, 1);
  });
});

describe("take", () => {
  const picks = [
    ["a list number", "2", "2026-01-02-0900-beta.md"],
    ["an exact slug", "alpha", "2026-01-01-0900-alpha.md"],
  ];

  for (const [name, pick, moved] of picks) {
    test(`${name} moves that entry to taken`, () => {
      plantThree();
      const result = run(["take", pick, "--workspace", space]);
      assert.deepEqual(result, {
        code: 0,
        out: `${join(pile, "taken", moved)}\n`,
        err: "",
      });
      assert.deepEqual(takenNames(), [moved]);
      assert.equal(pileNames().length, 2);
      assert.equal(existsSync(join(pile, moved)), false);
    });
  }

  const refused = [
    ["a number past the end", "9"],
    ["zero", "0"],
    ["a parent path", "../x"],
    ["an absolute path", join(tmpdir(), "x")],
    ["a file name", "2026-01-02-0900-beta.md"],
    ["a partial slug", "bet"],
    ["an empty pick", ""],
  ];

  for (const [name, pick] of refused) {
    test(`${name} is refused and nothing moves`, () => {
      plantThree();
      const result = run(["take", pick, "--workspace", space]);
      assert.equal(result.code, 1);
      assert.equal(result.out, "");
      assert.equal(pileNames().length, 3);
      assert.equal(existsSync(join(pile, "taken")), false);
    });
  }

  test("a symlinked entry cannot be taken", posixOnly("links"), () => {
    writeFileSync(join(root, "outside.md"), brief("Outside"));
    symlinkSync(
      join(root, "outside.md"),
      join(pile, "2026-01-02-0900-link.md"),
    );
    assert.equal(takeEntry(space, "link"), null);
    assert.equal(takeEntry(space, "1"), null);
    assert.equal(existsSync(join(root, "outside.md")), true);
  });

  test("a FIFO named x.md cannot be taken", posixOnly("fifo"), () => {
    spawnSync("mkfifo", [join(pile, "x.md")]);
    assert.equal(takeEntry(space, "x"), null);
    assert.equal(takeEntry(space, "1"), null);
  });

  test("a file in place of the taken folder throws", () => {
    plantThree();
    writeFileSync(join(pile, "taken"), "");
    assert.throws(() => takeEntry(space, "1"), /not a folder/);
    assert.equal(pileNames().length, 3);
  });
});

describe("usage", () => {
  const bad = [
    ["no action", []],
    ["an unknown action", ["drop", "1"]],
    ["take without a pick", ["take"]],
    ["list with an extra word", ["list", "1"]],
  ];

  for (const [name, argv] of bad) {
    test(`${name} exits 2`, () => {
      const result = run([...argv, "--workspace", space]);
      assert.equal(result.code, 2);
      assert.match(result.err, /^Usage: agency\.mjs see-ya/);
    });
  }
});
