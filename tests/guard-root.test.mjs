import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoRoot } from "./helpers/mca-fixture.mjs";

const script = join(repoRoot, "scripts", "guard-root.mjs");

function guarded(body) {
  const cwd = mkdtempSync(join(tmpdir(), "mca-guard-root-"));
  try {
    return spawnSync(process.execPath, [script, process.execPath, "-e", body], {
      cwd,
      encoding: "utf8",
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("guard-root passes a run that leaves the root alone", () => {
  assert.equal(guarded("0").status, 0);
});

test("guard-root fails a run that writes into the root", () => {
  const result = guarded('require("node:fs").writeFileSync("stray", "")');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /new entries.*stray/);
});

test("guard-root passes the exit status of the wrapped command through", () => {
  assert.equal(guarded("process.exit(3)").status, 3);
});
