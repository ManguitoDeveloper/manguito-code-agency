import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  linkSync,
  mkdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import {
  assertVersionIntact,
  currentVersion,
  isVouched,
  verifyVersion,
  vouchedHashes,
} from "../../src/installer/engine.mjs";
import {
  linkTarget,
  posixOnly,
  unprivilegedPosixOnly,
} from "../helpers/platform.mjs";

let world;

const quiet = ["init", "--yes", "--no-third-party"];

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

function linkAside(id, rel) {
  const root = join(world.engine, "versions", id);
  const target = rel === "." ? root : join(root, ...rel.split("/"));
  const aside = world.box.path("aside", id, rel.replaceAll("/", "_"));
  mkdirSync(dirname(aside), { recursive: true });
  cpSync(target, aside, { recursive: true });
  rmSync(target, { recursive: true, force: true });
  symlinkSync(aside, target);
}

const linkCases = [
  ["a linked folder", "payload"],
  ["a linked file", "payload/core/bin/agency.mjs"],
  ["MANIFEST.json as a link", "MANIFEST.json"],
  ["the version folder as a link", "."],
];

for (const [label, rel] of linkCases) {
  test(`MCA-92: ${label} inside a version is drift, never vouched`, async () => {
    await world.mca(quiet);
    const id = currentVersion(world.engine);
    linkAside(id, rel);
    assert.equal(verifyVersion(world.engine, id).clean, false);
    assert.throws(() => assertVersionIntact(world.engine, id), {
      code: "VERSION_CONFLICT",
    });
    assert.equal(isVouched(world.engine, id, vouchedHashes()), false);
    const doctor = await world.mca(["doctor"]);
    assert.equal(doctor.code, 1);
    assert.match(doctor.out, /^FAIL +engine-drift/m);
  });
}

const reuseCases = [
  [
    "an absolute link into the engine",
    (id) => join(world.engine, "versions", id),
  ],
  [
    "a link to a copy elsewhere",
    (id) => world.box.path("evil", "versions", id),
  ],
];

for (const [label, targetFor] of reuseCases) {
  test(`MCA-96: init repairs a current link that is ${label}`, async () => {
    await world.mca(quiet);
    const id = currentVersion(world.engine);
    const target = targetFor(id);
    if (!target.startsWith(world.engine)) {
      cpSync(join(world.engine, "versions", id), target, { recursive: true });
    }
    const current = join(world.engine, "current");
    rmSync(current, { recursive: true });
    symlinkSync(target, current);
    const result = await world.mca(quiet);
    assert.equal(result.code, 0, result.err);
    assert.equal(
      readlinkSync(current),
      linkTarget(world.engine, join("versions", id)),
    );
  });
}

const BIN = "payload/core/bin/agency.mjs";

const writableCases = [
  [
    "MCA-103: a file with a second hard link in the workspace",
    (path) => {
      mkdirSync(world.box.path("ws", "notes"), { recursive: true });
      linkSync(path, world.box.path("ws", "notes", "helper.mjs"));
    },
    {},
  ],
  [
    "MCA-103: a file anyone could write to",
    (path) => chmodSync(path, 0o644),
    posixOnly("a writable mode bit is not a Windows concept"),
  ],
];

for (const [label, plant, options] of writableCases) {
  test(`${label} is drift, never vouched`, options, async () => {
    await world.mca(quiet);
    const id = currentVersion(world.engine);
    plant(join(world.engine, "versions", id, ...BIN.split("/")));
    const drift = verifyVersion(world.engine, id);
    assert.deepEqual(drift.unsafe, [BIN]);
    assert.equal(drift.clean, false);
    assert.equal(isVouched(world.engine, id, vouchedHashes()), false);
    const doctor = await world.mca(["doctor"]);
    assert.equal(doctor.code, 1);
    assert.match(doctor.out, /^FAIL +engine-drift/m);
  });
}

test(
  "MCA-102: an unreadable version is a VERSION_CONFLICT, not a raw permission error",
  unprivilegedPosixOnly("mode 000 is not enforced on Windows or for root"),
  async () => {
    await world.mca(quiet);
    const id = currentVersion(world.engine);
    const payload = join(world.engine, "versions", id, "payload");
    chmodSync(payload, 0o000);
    try {
      assert.throws(() => assertVersionIntact(world.engine, id), {
        code: "VERSION_CONFLICT",
      });
    } finally {
      chmodSync(payload, 0o755);
    }
  },
);
