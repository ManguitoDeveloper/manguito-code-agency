import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  symlinkSync,
} from "node:fs";
import {
  assertEnginePermissions,
  createConfinement,
  InstallerError,
  isInside,
  realpathDeep,
} from "../../src/installer/confine.mjs";
import { makeSandbox } from "../helpers/installer-fixture.mjs";
import { posixOnly } from "../helpers/platform.mjs";

let box;
let confinement;

beforeEach(() => {
  box = makeSandbox();
  box.repo("ws", "repo-a");
  box.repo("ws", "repo-b");
  box.mkdir("ws", ".agents");
  box.mkdir("engine");
  box.mkdir("outside");
  box.write("outside/secret.txt", "secret");
  confinement = createConfinement({
    workspace: box.path("ws"),
    engine: box.path("engine"),
    childRepos: ["repo-a", "repo-b"],
  });
});

afterEach(() => box.cleanup());

const allowed = [
  ["file in the workspace", (b) => b.path("ws", "AGENTS.md")],
  [
    "new nested path in the workspace",
    (b) => b.path("ws", ".agents", "memory", "x", "y.md"),
  ],
  [
    "relative path resolved against the workspace",
    () => ".claude/settings.json",
  ],
  ["the workspace root", (b) => b.path("ws")],
];

for (const [label, pick] of allowed) {
  test(`allows ${label}`, () => {
    assert.ok(confinement.check(pick(box)));
  });
}

const refused = [
  ["outside both roots", (b) => b.path("outside", "x"), "OUTSIDE_ROOTS"],
  [
    "sibling of the workspace sharing a prefix",
    (b) => `${b.path("ws")}-other/x`,
    "OUTSIDE_ROOTS",
  ],
  ["dot-dot segment", () => "../outside/x", "PATH_TRAVERSAL"],
  [
    "embedded dot-dot",
    (b) => `${b.path("ws")}/.agents/../../outside/x`,
    "PATH_TRAVERSAL",
  ],
  ["child repo root", (b) => b.path("ws", "repo-a"), "CHILD_REPO"],
  [
    "file in a child repo",
    (b) => b.path("ws", "repo-a", "src", "x.js"),
    "CHILD_REPO",
  ],
  [
    "git dir of a child repo",
    (b) => b.path("ws", "repo-b", ".git", "config"),
    "CHILD_REPO",
  ],
  ["relative path into a child repo", () => "repo-a/AGENTS.md", "CHILD_REPO"],
  [
    "engine version path",
    (b) => b.path("engine", "versions", "1.0.0", "a.mjs"),
    "ENGINE_PATH",
  ],
  ["the engine root", (b) => b.path("engine"), "ENGINE_PATH"],
  ["empty path", () => "", "INVALID_PATH"],
  ["NUL byte", (b) => `${b.path("ws")}/a\0b`, "INVALID_PATH"],
];

for (const [label, pick, code] of refused) {
  test(`refuses ${label}`, () => {
    assert.throws(() => confinement.check(pick(box)), { code });
  });
}

const escapes = [
  [
    "directory symlink to outside",
    (b) => [b.path("outside"), "esc"],
    "esc/new.txt",
    "LINK_IN_PATH",
  ],
  [
    "file symlink to outside",
    (b) => [b.path("outside", "secret.txt"), "esc"],
    "esc",
    "OUTSIDE_ROOTS",
  ],
  [
    "directory symlink to a child repo",
    (b) => [b.path("ws", "repo-a"), "esc"],
    "esc/x",
    "LINK_IN_PATH",
  ],
  [
    "dangling symlink",
    (b) => [b.path("outside", "missing"), "esc"],
    "esc",
    "DANGLING_LINK",
  ],
  [
    "nested symlink chain",
    (b) => [b.path("outside"), ".agents/chain"],
    ".agents/chain/deep/x",
    "LINK_IN_PATH",
  ],
];

for (const [label, plan, probe, code] of escapes) {
  test(`refuses a symlink escape: ${label}`, () => {
    const [target, linkRel] = plan(box);
    symlinkSync(target, box.path("ws", linkRel));
    assert.throws(() => confinement.check(box.path("ws", probe)), { code });
    assert.throws(
      () => confinement.writeFile(box.path("ws", probe), "x"),
      InstallerError,
    );
    assert.equal(
      readFileSync(box.path("outside", "secret.txt"), "utf8"),
      "secret",
    );
    assert.equal(existsSync(box.path("outside", "new.txt")), false);
  });
}

test("a link leaf can be replaced itself without following it", () => {
  symlinkSync(box.path("outside"), box.path("ws", "core"));
  assert.throws(() => confinement.check(box.path("ws", "core")), {
    code: "OUTSIDE_ROOTS",
  });
  assert.equal(
    confinement.check(box.path("ws", "core"), { leaf: "self" }),
    box.path("ws", "core"),
  );
  confinement.remove(box.path("ws", "core"));
  assert.equal(existsSync(box.path("ws", "core")), false);
  assert.equal(existsSync(box.path("outside", "secret.txt")), true);
});

const ownedLeaves = [
  [".mcp.json", "inside"],
  [".agents/kit.json", "inside"],
  [".claude/settings.json", "inside"],
  [".agents/overlay/rules/x.md", "inside"],
  [".agents/overlay/roles/x.md", "outside"],
];

for (const [rel, where] of ownedLeaves) {
  test(`MCA-88: a kit-owned file that is a link is refused even when it points ${where}: ${rel}`, () => {
    box.write("ws/notes/target.txt", "notes");
    box.mkdir("ws", ".claude");
    box.mkdir("ws", ".agents", "overlay", "rules");
    box.mkdir("ws", ".agents", "overlay", "roles");
    const target =
      where === "inside"
        ? box.path("ws", "notes", "target.txt")
        : box.path("outside", "secret.txt");
    symlinkSync(target, box.path("ws", rel));
    assert.throws(() => confinement.writeFile(box.path("ws", rel), "x"), {
      code: "LINK_IN_PATH",
    });
    assert.equal(readFileSync(target, "utf8").includes("x"), false);
    assert.equal(
      confinement.check(box.path("ws", rel), { leaf: "self" }),
      box.path("ws", rel),
    );
  });
}

test("child repo write is refused and nothing is created", () => {
  assert.throws(
    () => confinement.writeFile(box.path("ws", "repo-a", "AGENTS.md"), "x"),
    {
      code: "CHILD_REPO",
    },
  );
  assert.equal(existsSync(box.path("ws", "repo-a", "AGENTS.md")), false);
  assert.throws(
    () => confinement.symlink("../x", box.path("ws", "repo-b", "link")),
    {
      code: "CHILD_REPO",
    },
  );
  assert.throws(() => confinement.mkdir(box.path("ws", "repo-b", "new")), {
    code: "CHILD_REPO",
  });
});

test("confined helpers write inside the workspace only", () => {
  confinement.writeFile(box.path("ws", ".agents", "a", "kit.json"), "{}");
  assert.throws(
    () => confinement.writeFile(box.path("engine", "engine.json"), "{}"),
    { code: "ENGINE_PATH" },
  );
  assert.equal(existsSync(box.path("engine", "engine.json")), false);
  confinement.symlink("../engine/current", box.path("ws", ".agents", "core"));
  assert.equal(
    lstatSync(box.path("ws", ".agents", "core")).isSymbolicLink(),
    true,
  );
  assert.throws(() => confinement.writeFile(box.path("outside", "x"), "x"), {
    code: "OUTSIDE_ROOTS",
  });
  assert.equal(existsSync(box.path("outside", "x")), false);
});

test("an exclusive write refuses a file that appeared first", () => {
  const target = box.path("ws", ".agents", "a", "file.md");
  confinement.writeFile(target, "first");
  assert.throws(() => confinement.writeFile(target, "second", { flag: "wx" }), {
    code: "PATH_TAKEN",
  });
  assert.equal(readFileSync(target, "utf8"), "first");
});

test(
  "an exclusive write refuses a planted link without writing through it",
  posixOnly("symlinks"),
  () => {
    const kept = box.path("ws", "kept.md");
    const target = box.path("ws", ".agents", "a", "file.md");
    box.write("ws/kept.md", "kept");
    confinement.mkdir(box.path("ws", ".agents", "a"));
    symlinkSync(kept, target);
    assert.throws(
      () => confinement.writeFile(target, "second", { flag: "wx" }),
      { code: "PATH_TAKEN" },
    );
    assert.equal(readFileSync(kept, "utf8"), "kept");
  },
);

test("the two roots must not contain each other", () => {
  assert.throws(
    () =>
      createConfinement({
        workspace: box.path("ws"),
        engine: box.path("ws", "eng"),
        childRepos: [],
      }),
    { code: "ROOTS_OVERLAP" },
  );
  assert.throws(
    () =>
      createConfinement({
        workspace: box.path("ws"),
        engine: box.path(),
        childRepos: [],
      }),
    { code: "ROOTS_OVERLAP" },
  );
});

test("childRepos is mandatory", () => {
  assert.throws(
    () =>
      createConfinement({
        workspace: box.path("ws"),
        engine: box.path("engine"),
      }),
    { code: "CHILD_REPOS_REQUIRED" },
  );
});

const insideCases = [
  ["same path", "/a/b", "/a/b", true],
  ["child", "/a/b/c", "/a/b", true],
  ["sibling with shared prefix", "/a/bc", "/a/b", false],
  ["parent", "/a", "/a/b", false],
];

for (const [label, child, root, expected] of insideCases) {
  test(`isInside: ${label}`, () => {
    assert.equal(isInside(child, root), expected);
  });
}

test("realpathDeep resolves the nearest existing ancestor", () => {
  assert.equal(
    realpathDeep(box.path("ws", "a", "b", "c")),
    box.path("ws", "a", "b", "c"),
  );
  symlinkSync(box.path("outside"), box.path("ws", "lnk"));
  assert.equal(
    realpathDeep(box.path("ws", "lnk", "n", "m")),
    box.path("outside", "n", "m"),
  );
});

const permissionCases = [
  ["0700", 0o700, undefined, null],
  ["0755", 0o755, undefined, null],
  ["0775 group writable", 0o775, undefined, "ENGINE_WRITABLE"],
  ["0777 world writable", 0o777, undefined, "ENGINE_WRITABLE"],
  ["0757 world writable", 0o757, undefined, "ENGINE_WRITABLE"],
  ["foreign owner", 0o700, () => process.getuid() + 1, "ENGINE_FOREIGN_OWNER"],
];

for (const [label, mode, uid, code] of permissionCases) {
  test(
    `engine permission check: ${label}`,
    posixOnly("mode bits and owner ids"),
    () => {
      chmodSync(box.path("engine"), mode);
      const options = uid ? { uid: uid() } : {};
      if (code === null) assertEnginePermissions(box.path("engine"), options);
      else
        assert.throws(
          () => assertEnginePermissions(box.path("engine"), options),
          { code },
        );
    },
  );
}

test("engine permission check rejects a missing path and a file", () => {
  assert.throws(() => assertEnginePermissions(box.path("nope")), {
    code: "ENGINE_MISSING",
  });
  assert.throws(
    () => assertEnginePermissions(box.path("outside", "secret.txt")),
    {
      code: "ENGINE_NOT_DIRECTORY",
    },
  );
});
