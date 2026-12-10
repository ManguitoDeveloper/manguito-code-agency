import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consentState } from "../../payload/core/lib/state/impeccable-consent.mjs";
import { runConsentCommand } from "../../payload/core/lib/state/cli.mjs";
import { posixOnly } from "../helpers/platform.mjs";

let root = "";
let space = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mca-consent-"));
  space = join(root, "ws");
  mkdirSync(space);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function plant(text, base = space) {
  mkdirSync(join(base, ".agents", "state"), { recursive: true });
  const file = join(base, ".agents", "state", "impeccable-consent.md");
  writeFileSync(file, text);
  return file;
}

function stateDir(base = space) {
  mkdirSync(join(base, ".agents", "state"), { recursive: true });
  return join(base, ".agents", "state", "impeccable-consent.md");
}

const readings = [
  ["allowed", "program: allowed\n", "allowed"],
  ["refused", "program: refused", "refused"],
  ["allowed without a newline", "program: allowed", "allowed"],
  ["garbage", "program: maybe", "missing"],
  ["empty", "", "missing"],
  ["over 64 bytes", `program: allowed${" ".repeat(80)}`, "missing"],
];

const linked = [
  [
    "a symlinked leaf",
    (other) => symlinkSync(plant("program: allowed\n", other), stateDir()),
  ],
  [
    "a hard-linked leaf",
    (other) => linkSync(plant("program: allowed\n", other), stateDir()),
  ],
  [
    "a symlinked state folder",
    (other) => {
      plant("program: allowed\n", other);
      mkdirSync(join(space, ".agents"), { recursive: true });
      symlinkSync(
        join(other, ".agents", "state"),
        join(space, ".agents", "state"),
      );
    },
  ],
  [
    "a symlinked .agents folder",
    (other) => {
      plant("program: allowed\n", other);
      symlinkSync(join(other, ".agents"), join(space, ".agents"));
    },
  ],
];

describe("consentState", () => {
  for (const [name, text, expected] of readings) {
    test(`${name} reads as ${expected}`, () => {
      plant(text);
      assert.equal(consentState(space), expected);
    });
  }

  for (const [name, build] of linked) {
    test(`${name} reads as missing`, posixOnly("links"), () => {
      build(join(root, "other"));
      assert.equal(consentState(space), "missing");
    });
  }

  test("no file reads as missing", () => {
    assert.equal(consentState(space), "missing");
  });

  test("a folder in place of the file reads as missing", () => {
    mkdirSync(join(space, ".agents", "state", "impeccable-consent.md"), {
      recursive: true,
    });
    assert.equal(consentState(space), "missing");
  });

  test(
    "a symlinked workspace still reads its own file",
    posixOnly("links"),
    () => {
      plant("program: allowed\n");
      const alias = join(root, "alias");
      symlinkSync(space, alias);
      assert.equal(consentState(alias), "allowed");
    },
  );
});

describe("agency.mjs consent impeccable", () => {
  function run(argv) {
    const out = [];
    const err = [];
    const code = runConsentCommand(argv, {
      cwd: root,
      write: (text) => out.push(text),
      writeErr: (text) => err.push(text),
    });
    return { code, out: out.join(""), err: err.join("") };
  }

  for (const [name, text, expected] of readings) {
    test(`prints ${expected} for ${name}`, () => {
      plant(text);
      assert.deepEqual(run(["impeccable", "--workspace", space]), {
        code: 0,
        out: `${expected}\n`,
        err: "",
      });
    });
  }

  test("rejects an unknown program", () => {
    const { code, err } = run(["other", "--workspace", space]);
    assert.equal(code, 2);
    assert.match(err, /Usage: agency.mjs consent impeccable/);
  });
});
