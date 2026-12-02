import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import {
  drainWarnings,
  enqueueWarnings,
  ensureHooksDir,
  hooksDir,
  isPrivateDir,
} from "../../payload/core/lib/hooks/queue.mjs";
import { runInSlot } from "../../payload/core/lib/hooks/test-slot.mjs";
import { posixOnly } from "../helpers/platform.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

const root = makeTempDir("mca-hooks-dir-");
after(() => rmSync(root, { recursive: true, force: true }));
const uid = process.getuid?.();

let counter = 0;
function fresh() {
  counter += 1;
  const tmp = join(root, `case-${counter}`);
  mkdirSync(tmp);
  return { tmp, env: { TMPDIR: tmp }, dir: join(tmp, `agency-hooks-${uid}`) };
}

test(
  "the default folder is per user and private",
  posixOnly("mode bits and owner ids"),
  () => {
    const { env, dir } = fresh();
    assert.equal(hooksDir(env), dir);
    assert.equal(ensureHooksDir(env), dir);
    assert.equal(lstatSync(dir).mode & 0o077, 0);
  },
);

const WIN_TEMP = "C:\\Users\\me\\AppData\\Local\\Temp";
const hooksDirTable = [
  [
    "Windows ignores a TMPDIR inherited from Git Bash",
    { TMPDIR: "/tmp" },
    { platform: "win32", tmp: WIN_TEMP },
    join(WIN_TEMP, "agency-hooks"),
  ],
  [
    "Windows without TMPDIR uses the per-user temp folder",
    {},
    { platform: "win32", tmp: WIN_TEMP },
    join(WIN_TEMP, "agency-hooks"),
  ],
  [
    "Linux keeps honouring TMPDIR",
    { TMPDIR: "/var/tmp" },
    { platform: "linux", tmp: "/tmp", uid: 7 },
    join("/var/tmp", "agency-hooks-7"),
  ],
  [
    "AGENCY_HOOKS_DIR wins on Windows too",
    { AGENCY_HOOKS_DIR: "D:\\hooks", TMPDIR: "/tmp" },
    { platform: "win32", tmp: WIN_TEMP },
    "D:\\hooks",
  ],
];

for (const [name, env, options, expected] of hooksDirTable) {
  test(`hooks folder: ${name}`, () => {
    assert.equal(hooksDir(env, options), expected);
  });
}

test("AGENCY_HOOKS_DIR overrides the default and is used as given", () => {
  const { tmp } = fresh();
  const env = { AGENCY_HOOKS_DIR: join(tmp, "custom") };
  assert.equal(ensureHooksDir(env), env.AGENCY_HOOKS_DIR);
  enqueueWarnings("s1", ["careful"], env);
  assert.deepEqual(drainWarnings("s1", env), ["careful"]);
});

const planters = {
  "a folder owned by someone else": (dir) => mkdirSync(dir, { mode: 0o700 }),
  "a group and world readable folder": (dir) => {
    mkdirSync(dir);
    chmodSync(dir, 0o755);
  },
  "a symlink to a folder the attacker controls": (dir, tmp) => {
    mkdirSync(join(tmp, "target"), { mode: 0o700 });
    symlinkSync(join(tmp, "target"), dir);
  },
};

for (const [label, plant] of Object.entries(planters)) {
  test(
    `the default folder is refused: ${label}`,
    posixOnly("mode bits, owner ids and symlinks"),
    () => {
      const { tmp, env, dir } = fresh();
      plant(dir, tmp);
      const asOther = label.includes("someone else") ? uid + 1 : uid;
      assert.equal(isPrivateDir(dir, { uid: asOther }), false);
      assert.equal(ensureHooksDir(env, { uid: asOther }), null);
    },
  );
}

for (const label of Object.keys(planters).slice(1)) {
  test(
    `queue and test slot skip a refused folder: ${label}`,
    posixOnly("mode bits, owner ids and symlinks"),
    async () => {
      const { tmp, env, dir } = fresh();
      planters[label](dir, tmp);
      enqueueWarnings("s1", ["careful"], env);
      assert.deepEqual(drainWarnings("s1", env), []);
      const holder = lstatSync(dir).isSymbolicLink()
        ? join(tmp, "target")
        : dir;
      assert.deepEqual(readdirSync(holder), []);
      const messages = [];
      const slotEnv = { ...process.env, ...env };
      delete slotEnv.AGENCY_HOOKS_DIR;
      const code = await runInSlot({
        workspace: tmp,
        command: [process.execPath, "-e", "process.exit(7)"],
        env: slotEnv,
        stderr: (text) => messages.push(text),
      });
      assert.equal(code, 7);
      assert.match(messages.join(""), /running without the slot/);
    },
  );
}
