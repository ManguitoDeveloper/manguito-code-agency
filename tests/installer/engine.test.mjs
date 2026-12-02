import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { join, relative, resolve } from "node:path";
import {
  acquireLock,
  assertSafeEngineDir,
  currentVersion,
  installVersion,
  listPackageFiles,
  listVersions,
  listWorkspaces,
  prepareEngine,
  readRegistry,
  registerWorkspace,
  resolveEngineHome,
  rollback,
  snapshotPackage,
  unregisterWorkspace,
  verifyVersion,
  withLock,
} from "../../src/installer/engine.mjs";
import { makeSandbox, writePackage } from "../helpers/installer-fixture.mjs";
import { linkTarget, onWindows, posixOnly } from "../helpers/platform.mjs";

const worker = fileURLToPath(
  new URL("../helpers/engine-worker.mjs", import.meta.url),
);
let box;
let home;
let engine;
let installedRoots;

beforeEach(() => {
  installedRoots = [];
  box = makeSandbox();
  home = box.mkdir("home");
  engine = box.path("home", "engine");
});

afterEach(() => box.cleanup());

function sha(text) {
  return createHash("sha256").update(text).digest("hex");
}

function digest(dir) {
  const out = {};
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      const rel = relative(dir, full);
      if (entry.isSymbolicLink()) out[rel] = `link:${readlinkSync(full)}`;
      else if (entry.isDirectory()) {
        out[rel] = "dir";
        visit(full);
      } else
        out[rel] = `file:${sha(readFileSync(full))}:${statSync(full).mode}`;
    }
  };
  visit(dir);
  return out;
}

function vouchedBy(roots) {
  return roots.map((root) => snapshotPackage(root).hash);
}

function install(packageRoot, options = {}) {
  installedRoots.push(packageRoot);
  return installVersion({
    engineHome: engine,
    packageRoot,
    homedir: home,
    vouched: new Set(vouchedBy(installedRoots)),
    ...options,
  });
}

function pkgWith(label, tree = {}, options = {}) {
  return writePackage(box, `pkg-${label}`, {
    tree: { "src/a.mjs": `export const v = "${label}";\n`, ...tree },
    ...options,
  });
}

function runningListing(roots) {
  const running = pkgWith("running");
  const releases = Object.fromEntries(
    roots.map((root, index) => [`r${index}`, snapshotPackage(root).hash]),
  );
  box.write(
    "pkg-running/payload/core/releases.json",
    JSON.stringify({ schema: 1, releases }),
  );
  return running;
}

function installLabels(labels) {
  const roots = labels.map((label) => pkgWith(label));
  const ids = roots.map((root) => install(root, { local: true }).id);
  return { ids, packageRoot: runningListing(roots) };
}

function run(mode, options, children = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [worker, mode, JSON.stringify(options)],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    children.push(child);
    child.on("error", reject);
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.on("close", (code) =>
      code === 0
        ? resolve(JSON.parse(out))
        : reject(new Error(`worker exited ${code}`)),
    );
  });
}

const resolveCases = [
  [
    "flag wins over env",
    { engine: "flag-dir", env: { MCA_ENGINE_HOME: "/env/dir" } },
    "flag",
    (b) => b.path("cwd", "flag-dir"),
  ],
  [
    "absolute flag",
    { engine: "/abs/engine", env: {} },
    "flag",
    (b) => resolve(b.path("cwd"), "/abs/engine"),
  ],
  [
    "env wins over default",
    { env: { MCA_ENGINE_HOME: "/env/dir" } },
    "env",
    (b) => resolve(b.path("cwd"), "/env/dir"),
  ],
  [
    "empty flag and env fall to default",
    { engine: "", env: { MCA_ENGINE_HOME: "" } },
    "default",
    (b) => b.path("home", "Documents", "Projects", ".manguito-code-agency"),
  ],
  [
    "default",
    { env: {} },
    "default",
    (b) => b.path("home", "Documents", "Projects", ".manguito-code-agency"),
  ],
];

for (const [label, options, source, expected] of resolveCases) {
  test(`resolveEngineHome: ${label}`, () => {
    box.mkdir("home", "Documents", "Projects");
    const result = resolveEngineHome({
      homedir: home,
      cwd: box.path("cwd"),
      ...options,
    });
    assert.equal(result.source, source);
    assert.equal(result.path, expected(box));
  });
}

test("a missing default parent stops and creates nothing", () => {
  assert.throws(() => resolveEngineHome({ homedir: home, env: {} }), {
    code: "ENGINE_DEFAULT_PARENT_MISSING",
  });
  assert.deepEqual(readdirSync(home), []);
});

test("an explicit flag or env path does not need the default parent", () => {
  assert.equal(
    resolveEngineHome({ homedir: home, engine: box.path("x"), env: {} }).source,
    "flag",
  );
  assert.equal(
    resolveEngineHome({
      homedir: home,
      env: { MCA_ENGINE_HOME: box.path("y") },
    }).source,
    "env",
  );
});

test("install never creates a missing parent folder", () => {
  const target = box.path(
    "home",
    "Documents",
    "Projects",
    ".manguito-code-agency",
  );
  assert.throws(() => install(pkgWith("a"), { engineHome: target }), {
    code: "ENGINE_PARENT_MISSING",
  });
  assert.deepEqual(readdirSync(home), []);
});

const unsafeCases = [
  ["the filesystem root", () => "/", "ENGINE_IS_ROOT"],
  ["the home folder itself", (b) => b.path("home"), "ENGINE_IS_HOME"],
  [
    "a folder containing the home folder",
    (b) => b.root,
    "ENGINE_CONTAINS_HOME",
  ],
  ["~/.claude", (b) => b.path("home", ".claude"), "ENGINE_IN_HARNESS_HOME"],
  [
    "inside ~/.gemini",
    (b) => b.path("home", ".gemini", "eng"),
    "ENGINE_IN_HARNESS_HOME",
  ],
  [
    "inside ~/.codex",
    (b) => b.path("home", ".codex", "eng"),
    "ENGINE_IN_HARNESS_HOME",
  ],
  ["a relative path", () => "relative/engine", "ENGINE_PATH_RELATIVE"],
  [
    "inside a git work tree",
    (b) => {
      b.repo("home", "repo");
      return b.path("home", "repo", "eng");
    },
    "ENGINE_IN_GIT",
  ],
  ["a git work tree root", (b) => b.repo("home", "repo2"), "ENGINE_IN_GIT"],
  [
    "a non-empty directory without engine.json",
    (b) => {
      b.write("home/data/file.txt", "x");
      return b.path("home", "data");
    },
    "ENGINE_NOT_EMPTY",
  ],
  ["a regular file", (b) => b.write("home/afile", "x"), "ENGINE_NOT_DIRECTORY"],
  [
    "inside the workspace",
    (b) => b.path("home", "ws", "eng"),
    "ENGINE_OVERLAPS_WORKSPACE",
  ],
  ["a parent of the workspace", (b) => b.path("home"), "ENGINE_IS_HOME"],
];

for (const [label, pick, code] of unsafeCases) {
  test(`refuses an unsafe engine path: ${label}`, () => {
    box.mkdir("home", "ws");
    const target = pick(box);
    const before = readdirSync(box.root, { recursive: true }).sort();
    assert.throws(
      () =>
        assertSafeEngineDir(target, {
          homedir: home,
          workspace: box.path("home", "ws"),
        }),
      { code },
    );
    assert.throws(
      () =>
        prepareEngine({
          engineHome: target,
          homedir: home,
          workspace: box.path("home", "ws"),
        }),
      { code },
    );
    assert.deepEqual(readdirSync(box.root, { recursive: true }).sort(), before);
  });
}

test(
  "a symlink pointing at the home folder is judged by its real path",
  posixOnly("symlinks need a privilege on Windows"),
  () => {
    symlinkSync(home, box.path("sneaky"));
    assert.throws(
      () => assertSafeEngineDir(box.path("sneaky"), { homedir: home }),
      { code: "ENGINE_IS_HOME" },
    );
  },
);

test("a non-empty directory with engine.json is accepted", () => {
  prepareEngine({ engineHome: engine, homedir: home });
  assert.equal(assertSafeEngineDir(engine, { homedir: home }), engine);
});

const markerCases = [
  ["another kit", { kit: "other", engineSchema: 1 }, "ENGINE_MARKER_INVALID"],
  [
    "a newer schema",
    { kit: "manguito-code-agency", engineSchema: 2 },
    "ENGINE_SCHEMA_NEWER",
  ],
];

for (const [label, marker, code] of markerCases) {
  test(`refuses an engine.json from ${label}`, () => {
    box.write("home/engine/engine.json", JSON.stringify(marker));
    assert.throws(() => prepareEngine({ engineHome: engine, homedir: home }), {
      code,
    });
  });
}

test(
  "prepareEngine creates a private engine dir with the marker",
  posixOnly("mode bits"),
  () => {
    prepareEngine({ engineHome: engine, homedir: home });
    assert.equal(statSync(engine).mode & 0o777, 0o700);
    assert.deepEqual(
      JSON.parse(readFileSync(join(engine, "engine.json"), "utf8")),
      {
        kit: "manguito-code-agency",
        engineSchema: 1,
      },
    );
  },
);

test("a group-writable engine dir is refused", posixOnly("mode bits"), () => {
  prepareEngine({ engineHome: engine, homedir: home });
  chmodSync(engine, 0o775);
  assert.throws(() => install(pkgWith("a")), { code: "ENGINE_WRITABLE" });
});

const filesetCases = [
  [
    "directories and root files",
    ["bin", "src", "payload"],
    [
      "LICENSE",
      "README.md",
      "bin/mca.mjs",
      "package.json",
      "payload/core/rules/x.md",
      "src/a.mjs",
    ],
  ],
  [
    "single file entry",
    ["bin/mca.mjs"],
    ["LICENSE", "README.md", "bin/mca.mjs", "package.json"],
  ],
  [
    "trailing slash and ./ prefix",
    ["./src/", "payload"],
    [
      "LICENSE",
      "README.md",
      "package.json",
      "payload/core/rules/x.md",
      "src/a.mjs",
    ],
  ],
  [
    "missing entry is skipped",
    ["src", "nope"],
    ["LICENSE", "README.md", "package.json", "src/a.mjs"],
  ],
];

for (const [label, files, expected] of filesetCases) {
  test(`package file set: ${label}`, () => {
    assert.deepEqual(
      listPackageFiles(writePackage(box, "p", { files })),
      expected,
    );
  });
}

const badFilesCases = [
  ["glob", ["src/*.mjs"], "PACKAGE_FILES_UNSUPPORTED"],
  ["negation", ["src", "!src/a.mjs"], "PACKAGE_FILES_UNSUPPORTED"],
  ["parent escape", ["../outside"], "PACKAGE_FILES_UNSUPPORTED"],
  ["absolute", ["/etc"], "PACKAGE_FILES_UNSUPPORTED"],
  ["dot", ["."], "PACKAGE_FILES_UNSUPPORTED"],
  ["empty list", [], "PACKAGE_FILES_MISSING"],
];

for (const [label, files, code] of badFilesCases) {
  test(`package file set refuses ${label}`, () => {
    assert.throws(() => listPackageFiles(writePackage(box, "p", { files })), {
      code,
    });
  });
}

test(
  "package file set skips symlinks and junk",
  posixOnly("symlinks need a privilege on Windows"),
  () => {
    const root = writePackage(box, "p");
    box.write("p/src/.DS_Store", "x");
    symlinkSync(box.path("home"), join(root, "src", "link"));
    assert.deepEqual(
      listPackageFiles(root).filter((file) => file.startsWith("src/")),
      ["src/a.mjs"],
    );
  },
);

test("install copies the file set with a MANIFEST and flips current", () => {
  const root = pkgWith("a");
  const result = install(root, { local: false });
  assert.equal(result.id, "1.0.0");
  assert.equal(result.reused, false);
  const version = join(engine, "versions", "1.0.0");
  const manifest = JSON.parse(
    readFileSync(join(version, "MANIFEST.json"), "utf8"),
  );
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.version, "1.0.0");
  const expectedFiles = listPackageFiles(root);
  assert.deepEqual(Object.keys(manifest.files), expectedFiles);
  for (const file of expectedFiles) {
    const content = readFileSync(join(root, file));
    assert.equal(
      manifest.files[file],
      createHash("sha256").update(content).digest("hex"),
    );
    assert.deepEqual(readFileSync(join(version, file)), content);
  }
  assert.equal(existsSync(join(version, "tests")), false);
  assert.equal(existsSync(join(version, "node_modules")), false);
  assert.equal(
    readlinkSync(join(engine, "current")),
    linkTarget(engine, join("versions", "1.0.0")),
  );
  assert.equal(currentVersion(engine), "1.0.0");
  assert.equal(
    existsSync(join(engine, "current", "payload", "core", "rules", "x.md")),
    true,
  );
  assert.equal(existsSync(join(engine, ".lock")), false);
  assert.deepEqual(verifyVersion(engine, "1.0.0").clean, true);
});

test(
  "installed files are read-only and keep the executable bit",
  posixOnly("executable bit"),
  () => {
    install(pkgWith("a"), { local: false });
    const version = join(engine, "versions", "1.0.0");
    assert.equal(statSync(join(version, "src", "a.mjs")).mode & 0o222, 0);
    assert.equal(statSync(join(version, "bin", "mca.mjs")).mode & 0o111, 0o111);
  },
);

const idCases = [
  ["a released package uses the bare version", { local: false }, /^1\.0\.0$/],
  [
    "a local checkout adds an 8 hex hash",
    { local: true },
    /^1\.0\.0\+[0-9a-f]{8}$/,
  ],
];

for (const [label, options, pattern] of idCases) {
  test(`version id: ${label}`, () => {
    assert.match(install(pkgWith("a"), options).id, pattern);
  });
}

test("a checkout with a .git entry is detected as local", () => {
  const root = pkgWith("a");
  mkdirSync(join(root, ".git"));
  assert.match(install(root).id, /^1\.0\.0\+[0-9a-f]{8}$/);
});

test("the local hash follows the manifest content", () => {
  const first = install(pkgWith("a"), { local: true }).id;
  const second = install(pkgWith("b"), { local: true }).id;
  const again = install(pkgWith("a"), { local: true }).id;
  assert.notEqual(first, second);
  assert.equal(first, again);
});

for (const version of ["../evil", "1.0/0", "", "-x", "a b"]) {
  test(`refuses package version ${JSON.stringify(version)}`, () => {
    assert.throws(
      () => install(writePackage(box, "bad", { version }), { local: false }),
      {
        code: "INVALID_VERSION",
      },
    );
    assert.equal(
      existsSync(join(engine, "versions"))
        ? readdirSync(join(engine, "versions")).length
        : 0,
      0,
    );
  });
}

test("installing the same package twice changes nothing", () => {
  const root = pkgWith("a");
  install(root, { local: false });
  const before = digest(engine);
  const stamp = lstatSync(join(engine, "versions", "1.0.0")).mtimeMs;
  const result = install(root, { local: false });
  assert.equal(result.reused, true);
  assert.deepEqual(digest(engine), before);
  assert.equal(lstatSync(join(engine, "versions", "1.0.0")).mtimeMs, stamp);
});

test("a released version id with different content is a conflict and leaves the copy intact", () => {
  install(pkgWith("a"), { local: false });
  const before = digest(engine);
  assert.throws(() => install(pkgWith("b"), { local: false }), {
    code: "VERSION_CONFLICT",
  });
  assert.deepEqual(digest(engine), before);
});

test("the second install of another version moves current and keeps the first", () => {
  const first = install(pkgWith("a"), { local: true });
  const second = install(pkgWith("b"), { local: true });
  assert.equal(second.previous, first.id);
  assert.equal(currentVersion(engine), second.id);
  assert.deepEqual(
    listVersions(engine).map((v) => v.id),
    [first.id, second.id],
  );
});

test("retention keeps the last 3 versions and current", () => {
  const ids = ["a", "b", "c", "d", "e"].map(
    (label) => install(pkgWith(label), { local: true }).id,
  );
  assert.deepEqual(
    listVersions(engine).map((v) => v.id),
    ids.slice(2),
  );
  assert.equal(currentVersion(engine), ids[4]);
  for (const id of ids.slice(0, 2))
    assert.equal(existsSync(join(engine, "versions", id)), false);
});

test("install reports the pruned versions", () => {
  const ids = ["a", "b", "c"].map(
    (label) => install(pkgWith(label), { local: true }).id,
  );
  const fourth = install(pkgWith("d"), { local: true });
  assert.deepEqual(fourth.removed, [ids[0]]);
});

test("rollback walks back through kept versions and stops at the oldest", () => {
  const { ids, packageRoot } = installLabels(["a", "b", "c"]);
  const options = { engineHome: engine, homedir: home, packageRoot };
  const steps = [];
  for (let index = 0; index < 2; index += 1) {
    steps.push(rollback(options).to);
  }
  assert.deepEqual(steps, [ids[1], ids[0]]);
  assert.equal(currentVersion(engine), ids[0]);
  assert.throws(() => rollback(options), {
    code: "NO_PREVIOUS_VERSION",
  });
  assert.equal(currentVersion(engine), ids[0]);
});

test("an install after a rollback keeps current and the newest others", () => {
  const { ids, packageRoot } = installLabels(["a", "b", "c"]);
  rollback({ engineHome: engine, homedir: home, packageRoot });
  const fourth = install(pkgWith("d"), { local: true });
  assert.equal(currentVersion(engine), fourth.id);
  assert.deepEqual(
    listVersions(engine).map((v) => v.id),
    [ids[1], ids[2], fourth.id],
  );
});

test("re-installing an older kept version makes it current again", () => {
  const ids = ["a", "b"].map(
    (label) => install(pkgWith(label), { local: true }).id,
  );
  const again = install(pkgWith("a"), { local: true });
  assert.equal(again.id, ids[0]);
  assert.equal(again.reused, true);
  assert.equal(currentVersion(engine), ids[0]);
});

test("rollback needs an installed engine and one version older than current", () => {
  assert.throws(() => rollback({ engineHome: engine, homedir: home }), {
    code: "ENGINE_MISSING",
  });
  install(pkgWith("a"), { local: true });
  assert.throws(() => rollback({ engineHome: engine, homedir: home }), {
    code: "NO_PREVIOUS_VERSION",
  });
});

test("leftover staging folders are cleaned on the next install", () => {
  install(pkgWith("a"), { local: true });
  mkdirSync(join(engine, "versions", ".staging-999-dead"));
  install(pkgWith("b"), { local: true });
  assert.equal(
    existsSync(join(engine, "versions", ".staging-999-dead")),
    false,
  );
});

test(
  "verifyVersion reports hand edits, deletions and extra files",
  { timeout: 60_000 },
  () => {
    const id = install(pkgWith("a"), { local: false }).id;
    const version = join(engine, "versions", id);
    chmodSync(join(version, "src", "a.mjs"), 0o644);
    writeFileSync(join(version, "src", "a.mjs"), "tampered");
    chmodSync(join(version, "README.md"), 0o644);
    writeFileSync(join(version, "README.md"), "x");
    chmodSync(join(version, "src", "a.mjs"), 0o444);
    chmodSync(join(version, "README.md"), 0o444);
    writeFileSync(join(version, "extra.txt"), "x");
    chmodSync(join(version, "extra.txt"), 0o444);
    const report = verifyVersion(engine, id);
    assert.deepEqual(report.modified, ["README.md", "src/a.mjs"]);
    assert.deepEqual(report.extra, ["extra.txt"]);
    assert.equal(report.clean, false);
  },
);

test("verifyVersion reports a missing file", () => {
  const id = install(pkgWith("a"), { local: false }).id;
  const version = join(engine, "versions", id);
  chmodSync(join(version, "MANIFEST.json"), 0o644);
  writeFileSync(
    join(version, "MANIFEST.json"),
    JSON.stringify({
      schema: 1,
      version: id,
      files: { "gone.txt": "0".repeat(64) },
    }),
    { mode: 0o644 },
  );
  assert.deepEqual(verifyVersion(engine, id).missing, ["gone.txt"]);
});

test(
  "registry stores real, unique, sorted workspace paths",
  { timeout: 60_000 },
  () => {
    install(pkgWith("a"), { local: true });
    const wsB = box.mkdir("ws-b");
    const wsA = box.mkdir("ws-a");
    symlinkSync(wsA, box.path("ws-link"), "junction");
    const options = { engineHome: engine, homedir: home };
    assert.equal(
      registerWorkspace({ workspacePath: wsB, ...options }).changed,
      true,
    );
    assert.equal(
      registerWorkspace({ workspacePath: box.path("ws-link"), ...options })
        .changed,
      true,
    );
    assert.equal(
      registerWorkspace({ workspacePath: wsA, ...options }).changed,
      false,
    );
    assert.deepEqual(listWorkspaces(options), [wsA, wsB]);
    assert.deepEqual(
      JSON.parse(readFileSync(join(engine, "workspaces.json"), "utf8")),
      {
        schema: 1,
        workspaces: [{ path: wsA }, { path: wsB }],
      },
    );
    assert.equal(
      unregisterWorkspace({ workspacePath: wsA, ...options }).changed,
      true,
    );
    assert.equal(
      unregisterWorkspace({ workspacePath: wsA, ...options }).changed,
      false,
    );
    assert.deepEqual(listWorkspaces(options), [wsB]);
  },
);

test("registering an unchanged workspace leaves the registry file untouched", () => {
  install(pkgWith("a"), { local: true });
  const options = { engineHome: engine, homedir: home };
  registerWorkspace({ workspacePath: box.mkdir("ws"), ...options });
  const before = digest(engine);
  registerWorkspace({ workspacePath: box.path("ws"), ...options });
  assert.deepEqual(digest(engine), before);
});

test("registering a missing workspace fails", () => {
  install(pkgWith("a"), { local: true });
  assert.throws(
    () =>
      registerWorkspace({
        workspacePath: box.path("nope"),
        engineHome: engine,
        homedir: home,
      }),
    {
      code: "ENOENT",
    },
  );
});

const registryCases = [
  ["newer schema", { schema: 2, workspaces: [] }, "REGISTRY_SCHEMA_NEWER"],
  ["workspaces not a list", { schema: 1, workspaces: {} }, "REGISTRY_INVALID"],
  ["entry without path", { schema: 1, workspaces: [{}] }, "REGISTRY_INVALID"],
  [
    "relative path",
    { schema: 1, workspaces: [{ path: "rel" }] },
    "REGISTRY_INVALID",
  ],
];

for (const [label, content, code] of registryCases) {
  test(`registry refuses ${label}`, () => {
    install(pkgWith("a"), { local: true });
    writeFileSync(join(engine, "workspaces.json"), JSON.stringify(content));
    assert.throws(() => readRegistry(engine), { code });
    assert.throws(() => listWorkspaces({ engineHome: engine, homedir: home }), {
      code,
    });
  });
}

test("registry rejects invalid JSON", () => {
  install(pkgWith("a"), { local: true });
  writeFileSync(join(engine, "workspaces.json"), "{nope");
  assert.throws(() => readRegistry(engine), { code: "REGISTRY_INVALID" });
});

function writeLock(info) {
  writeFileSync(
    join(engine, ".lock"),
    typeof info === "string" ? info : JSON.stringify(info),
  );
}

function deadPid() {
  return spawnSync(process.execPath, ["-e", ""]).pid;
}

const staleCases = [
  [
    "dead owner on this host",
    () => ({
      pid: deadPid(),
      host: hostname(),
      token: "t",
      createdAt: Date.now(),
    }),
    {},
  ],
  [
    "owner older than staleMs",
    () => ({
      pid: process.pid,
      host: hostname(),
      token: "t",
      createdAt: Date.now() - 120_000,
    }),
    { staleMs: 60_000 },
  ],
  [
    "unparseable content with an old timestamp",
    () => "garbage",
    { now: () => Date.now() + 120_000, staleMs: 60_000 },
  ],
  [
    "a foreign host past the age limit",
    () => ({
      pid: 1,
      host: "other-host",
      token: "t",
      createdAt: Date.now() - 120_000,
    }),
    { staleMs: 60_000 },
  ],
];

for (const [label, make, options] of staleCases) {
  test(`stale lock is broken: ${label}`, () => {
    prepareEngine({ engineHome: engine, homedir: home });
    writeLock(make());
    let ran = false;
    withLock(
      engine,
      () => {
        ran = true;
      },
      { timeoutMs: 2000, ...options },
    );
    assert.equal(ran, true);
    assert.equal(existsSync(join(engine, ".lock")), false);
    assert.deepEqual(
      readdirSync(engine).filter((name) => name.startsWith(".lock")),
      [],
    );
  });
}

const liveCases = [
  [
    "a live owner",
    () => ({
      pid: process.pid,
      host: hostname(),
      token: "t",
      createdAt: Date.now(),
    }),
  ],
  [
    "a foreign host within the age limit",
    () => ({ pid: 1, host: "other-host", token: "t", createdAt: Date.now() }),
  ],
  ["fresh unparseable content", () => "garbage"],
];

for (const [label, make] of liveCases) {
  test(`live lock is respected: ${label}`, () => {
    prepareEngine({ engineHome: engine, homedir: home });
    writeLock(make());
    assert.throws(
      () =>
        acquireLock(engine, { timeoutMs: 100, retryMs: 10, staleMs: 60_000 }),
      {
        code: "LOCK_TIMEOUT",
      },
    );
    assert.equal(existsSync(join(engine, ".lock")), true);
  });
}

test("release only removes the lock it owns", () => {
  prepareEngine({ engineHome: engine, homedir: home });
  const release = acquireLock(engine);
  writeLock({
    pid: process.pid,
    host: hostname(),
    token: "someone-else",
    createdAt: Date.now(),
  });
  release();
  assert.equal(
    JSON.parse(readFileSync(join(engine, ".lock"), "utf8")).token,
    "someone-else",
  );
});

test("the lock is released when the guarded work throws", () => {
  prepareEngine({ engineHome: engine, homedir: home });
  assert.throws(
    () =>
      withLock(engine, () => {
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.equal(existsSync(join(engine, ".lock")), false);
});

test("an install breaks a stale lock left by a crashed run", () => {
  prepareEngine({ engineHome: engine, homedir: home });
  writeLock({
    pid: deadPid(),
    host: hostname(),
    token: "t",
    createdAt: Date.now(),
  });
  assert.equal(
    install(pkgWith("a"), { local: true, lock: { timeoutMs: 2000 } }).reused,
    false,
  );
  assert.equal(existsSync(join(engine, ".lock")), false);
});

test(
  "concurrent flips never expose a broken current",
  { timeout: 60_000 },
  async () => {
    const ids = ["a", "b"].map(
      (label) => install(pkgWith(label), { local: true }).id,
    );
    const children = [];
    const flippers = [1, 2, 3].map(() =>
      run("flip", { engine, ids, rounds: 200 }, children),
    );
    let running = true;
    let workerError = null;
    const finished = Promise.all(flippers).then(
      () => {
        running = false;
      },
      (error) => {
        workerError = error;
        running = false;
        for (const child of children) child.kill();
      },
    );
    const failures = [];
    let reads = 0;
    while (running) {
      if (!onWindows) {
        try {
          readlinkSync(join(engine, "current"));
        } catch (error) {
          if (error.code !== "EINVAL") failures.push(error.code);
        }
      }
      const seen = currentVersion(engine);
      if (!ids.includes(seen)) failures.push(String(seen));
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await finished;
    assert.equal(workerError, null);
    assert.deepEqual(failures, []);
    assert.ok(reads > 0);
    assert.ok(ids.includes(currentVersion(engine)));
    assert.deepEqual(
      readdirSync(engine).filter((name) => name.startsWith(".current-")),
      [],
    );
  },
);

test(
  "concurrent installs of the same package copy once and agree",
  { timeout: 60_000 },
  async () => {
    const packageRoot = pkgWith("same");
    prepareEngine({ engineHome: engine, homedir: home });
    const results = await Promise.all(
      [1, 2, 3, 4].map(() =>
        run("install", {
          engine,
          packageRoot,
          homedir: home,
          local: true,
          vouched: vouchedBy([packageRoot]),
        }),
      ),
    );
    assert.equal(new Set(results.map((r) => r.id)).size, 1);
    assert.equal(results.filter((r) => !r.reused).length, 1);
    assert.equal(currentVersion(engine), results[0].id);
    assert.equal(listVersions(engine).length, 1);
    assert.equal(verifyVersion(engine, results[0].id).clean, true);
    assert.equal(existsSync(join(engine, ".lock")), false);
  },
);

test(
  "concurrent installs of different packages serialize and keep a valid current",
  { timeout: 60_000 },
  async () => {
    const roots = ["p", "q", "r", "s"].map((label) => pkgWith(label));
    prepareEngine({ engineHome: engine, homedir: home });
    const results = await Promise.all(
      roots.map((packageRoot) =>
        run("install", {
          engine,
          packageRoot,
          homedir: home,
          local: true,
          vouched: vouchedBy(roots),
        }),
      ),
    );
    assert.equal(new Set(results.map((r) => r.id)).size, 4);
    const kept = listVersions(engine).map((v) => v.id);
    assert.equal(kept.length, 3);
    assert.ok(kept.includes(currentVersion(engine)));
    for (const id of kept) assert.equal(verifyVersion(engine, id).clean, true);
    assert.equal(existsSync(join(engine, ".lock")), false);
  },
);
