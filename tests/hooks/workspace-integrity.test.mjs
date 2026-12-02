import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { treeHash } from "../../payload/core/lib/digest.mjs";
import {
  EMPTY_LOCK,
  makeHookWorld,
  parseOut,
  realCore,
} from "../helpers/hooks-fixture.mjs";

const worlds = [];
function world() {
  const made = makeHookWorld({ kit: { gates: { guard: { enabled: false } } } });
  worlds.push(made);
  return made;
}
after(() => worlds.forEach((made) => made.cleanup()));

const push = "git push --force origin main";

function verdict(w) {
  const stdin = w.fixture("claude", "pre-tool-bash", {
    cwd: w.workspace,
    tool_input: { command: push },
  });
  return parseOut(w.run("claude", "pre-tool", stdin))?.hookSpecificOutput
    .permissionDecision;
}

function sessionStart(w) {
  return w.run("claude", "session-start", w.fixture("claude", "session-start"));
}

const edit = (w, rel, text) => {
  mkdirSync(join(w.workspace, rel, ".."), { recursive: true });
  writeFileSync(join(w.workspace, rel), text);
};

function copyCore(w) {
  const core = join(w.workspace, ".agents", "core");
  rmSync(core, { recursive: true });
  cpSync(realCore, core, { recursive: true });
  w.reseal({
    ...EMPTY_LOCK,
    entries: [{ path: ".agents/core", mode: "copied", sha256: treeHash(core) }],
  });
}

const lapses = [
  [
    "kit.json is edited",
    (w) => {
      const path = join(w.workspace, ".agents", "kit.json");
      const kit = JSON.parse(readFileSync(path, "utf8"));
      kit.gates = { notify: { enabled: true, command: "true" } };
      writeFileSync(path, JSON.stringify(kit));
    },
    /\.agents\/kit\.json changed since the last mca init/,
  ],
  [
    "an overlay rule is added",
    (w) => edit(w, ".agents/overlay/rules/new.md", "# rule\n"),
    /overlay\/rules\/new\.md changed/,
  ],
  [
    "the install record is deleted",
    (w) => unlinkSync(join(w.workspace, ".agents", "kit.lock.json")),
    /no install record/,
  ],
  [
    "the install record is not signed by this engine",
    (w) => edit(w, ".agents/kit.lock.json", JSON.stringify({ ...EMPTY_LOCK })),
    /not written by the kit/,
  ],
  [
    "the install record seals no inputs",
    (w) => {
      const path = join(w.workspace, ".agents", "kit.lock.json");
      const lock = JSON.parse(readFileSync(path, "utf8"));
      delete lock.inputs;
      writeFileSync(path, JSON.stringify(lock));
    },
    /not written by the kit/,
  ],
  [
    "a copied core was edited",
    (w) => {
      copyCore(w);
      writeFileSync(join(w.workspace, ".agents", "core", "extra.mjs"), "x");
    },
    /no longer matches the copy recorded/,
  ],
  [
    "a copied core has no record",
    (w) => {
      copyCore(w);
      w.reseal();
    },
    /does not vouch for/,
  ],
];

test("a clean registered workspace keeps its own settings", () => {
  const w = world();
  assert.equal(verdict(w), undefined);
  assert.equal(sessionStart(w), "");
});

for (const [label, lapse, reason] of lapses) {
  test(`MCA-89: hooks run guard-only and say why when ${label}`, () => {
    const w = world();
    lapse(w);
    assert.equal(verdict(w), "deny");
    assert.match(sessionStart(w), reason);
    assert.match(sessionStart(w), /Hooks run guard-only here/);
  });
}

test("MCA-89: resealing after a reviewed edit trusts the workspace again", () => {
  const w = world();
  edit(w, ".agents/overlay/rules/new.md", "# rule\n");
  assert.equal(verdict(w), "deny");
  w.reseal();
  assert.equal(verdict(w), undefined);
});
