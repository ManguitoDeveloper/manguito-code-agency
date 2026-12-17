import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearConsent,
  consentRel,
  consentState,
  writeConsent,
} from "../../payload/core/lib/state/program-consent.mjs";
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

describe("mca.mjs consent impeccable", () => {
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
    assert.match(
      err,
      /Usage: mca.mjs consent <impeccable\|design-taste-frontend>/,
    );
  });
});

describe("mca.mjs consent impeccable allow|refuse|clear", () => {
  const consentFile = () =>
    join(space, ".agents", "state", "impeccable-consent.md");

  async function runWrite(action, { tty = true, reply = "yes" } = {}) {
    const out = [];
    const err = [];
    const asked = [];
    const code = await runConsentCommand(
      ["impeccable", action, "--workspace", space],
      {
        cwd: root,
        isTty: () => tty,
        ask: (question) => {
          asked.push(question);
          return Promise.resolve(reply);
        },
        write: (text) => out.push(text),
        writeErr: (text) => err.push(text),
      },
    );
    return { code, out: out.join(""), err: err.join(""), asked };
  }

  const answers = [
    ["allow", "program: allowed\n", "allowed", /\nRun mca update to install/],
    ["refuse", "program: refused\n", "refused", /^(?![\s\S]*mca update)/],
  ];

  for (const [action, text, state, hint] of answers) {
    test(`${action} writes the answer after a typed yes`, async () => {
      mkdirSync(join(space, ".agents"));
      const result = await runWrite(action);
      assert.equal(result.code, 0);
      assert.match(result.out, /downloads a binary/);
      assert.match(result.out, new RegExp(`${state}\\n`));
      assert.match(result.out, hint);
      assert.equal(readFileSync(consentFile(), "utf8"), text);
      assert.equal(consentState(space), state);
      assert.deepEqual(readdirSync(join(space, ".agents", "state")), [
        "impeccable-consent.md",
      ]);
    });
  }

  test("an answer replaces the previous one", async () => {
    plant("program: allowed\n");
    await runWrite("refuse");
    assert.equal(consentState(space), "refused");
  });

  test("clear removes the file after a typed yes", async () => {
    plant("program: allowed\n");
    const result = await runWrite("clear");
    assert.equal(result.code, 0);
    assert.equal(existsSync(consentFile()), false);
    assert.equal(consentState(space), "missing");
  });

  test("without a TTY nothing is asked or written", async () => {
    mkdirSync(join(space, ".agents"));
    const result = await runWrite("allow", { tty: false });
    assert.equal(result.code, 1);
    assert.match(result.err, /your own terminal/);
    assert.deepEqual(result.asked, []);
    assert.equal(existsSync(consentFile()), false);
  });

  const notYes = ["", "y", "Yes", "yes please", "no", "YES"];

  for (const reply of notYes) {
    test(`the reply ${JSON.stringify(reply)} changes nothing`, async () => {
      mkdirSync(join(space, ".agents"));
      const result = await runWrite("allow", { reply });
      assert.equal(result.code, 1);
      assert.equal(existsSync(consentFile()), false);
    });
  }

  test("a yes with spaces around it counts", async () => {
    mkdirSync(join(space, ".agents"));
    assert.equal((await runWrite("allow", { reply: " yes \n" })).code, 0);
  });

  for (const [name, build] of linked) {
    test(`${name} is refused and left alone`, posixOnly("links"), async () => {
      build(join(root, "other"));
      const result = await runWrite("allow");
      assert.equal(result.code, 1);
      assert.match(result.err, /link/);
      assert.equal(consentState(space), "missing");
      assert.equal(
        readFileSync(
          join(root, "other", ".agents", "state", "impeccable-consent.md"),
          "utf8",
        ),
        "program: allowed\n",
      );
    });
  }

  test("a missing .agents folder is refused", async () => {
    const result = await runWrite("allow");
    assert.equal(result.code, 1);
    assert.equal(existsSync(join(space, ".agents")), false);
  });

  test("writeConsent returns null for a folder in place of the file", () => {
    mkdirSync(consentFile(), { recursive: true });
    assert.equal(writeConsent(space, "allowed"), null);
  });

  test("rejects an unknown action", async () => {
    const result = await runWrite("grant");
    assert.equal(result.code, 2);
    assert.match(
      result.err,
      /Usage: mca.mjs consent <impeccable\|design-taste-frontend>/,
    );
  });
});

describe("consent per gated skill", () => {
  const skills = ["impeccable", "design-taste-frontend"];

  for (const skill of skills) {
    test(`${skill}: the file is ${skill}-consent.md and answers stay apart`, () => {
      mkdirSync(join(space, ".agents"));
      writeConsent(space, "allowed", skill);
      const other = skills.find((name) => name !== skill);
      assert.equal(consentState(space, skill), "allowed");
      assert.equal(consentState(space, other), "missing");
      assert.deepEqual(readdirSync(join(space, ".agents", "state")), [
        `${skill}-consent.md`,
      ]);
    });

    test(`${skill}: clear removes only its own file`, () => {
      mkdirSync(join(space, ".agents"));
      for (const name of skills) writeConsent(space, "refused", name);
      assert.equal(clearConsent(space, skill), true);
      assert.equal(consentState(space, skill), "missing");
      assert.equal(
        consentState(
          space,
          skills.find((name) => name !== skill),
        ),
        "refused",
      );
    });
  }

  test("a skill outside the gated list has no consent file", () => {
    assert.throws(() => consentRel("other"), /Not a gated skill/);
    assert.throws(() => consentState(space, "../x"), /Not a gated skill/);
    assert.throws(() => writeConsent(space, "allowed", "other"));
  });

  test("the command reads, notices and writes the taste answer", async () => {
    mkdirSync(join(space, ".agents"));
    const out = [];
    const err = [];
    const deps = {
      cwd: root,
      isTty: () => true,
      ask: () => Promise.resolve("yes"),
      write: (text) => out.push(text),
      writeErr: (text) => err.push(text),
    };
    const args = ["design-taste-frontend", "allow", "--workspace", space];
    assert.equal(await runConsentCommand(args, deps), 0);
    const text = out.join("");
    assert.match(text, /launch Chrome/);
    assert.match(text, /install design-taste-frontend's program/);
    assert.equal(consentState(space, "design-taste-frontend"), "allowed");
    assert.equal(consentState(space), "missing");
    out.length = 0;
    const read = ["design-taste-frontend", "--workspace", space];
    assert.equal(await runConsentCommand(read, deps), 0);
    assert.equal(out.join(""), "allowed\n");
  });
});
