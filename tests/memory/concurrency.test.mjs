import { after, test } from "node:test";
import assert from "node:assert/strict";
import { makeMemoryWorld } from "../helpers/memory-fixture.mjs";

const w = makeMemoryWorld();
after(() => w.cleanup());

const WORKERS = 8;
const PER_WORKER = 25;
const TOTAL = WORKERS * PER_WORKER;

test("8 processes x 25 adds lose nothing and leave a consistent index and journal", async (t) => {
  const started = Date.now();
  const labels = Array.from({ length: WORKERS }, (_, n) => `w${n}`);
  await Promise.all(labels.map((label) => w.spawnWorker(label, PER_WORKER)));
  t.diagnostic(
    `${TOTAL} adds across ${WORKERS} processes: ${Date.now() - started} ms`,
  );
  assert.equal(w.entryFiles().length, TOTAL);
  const lines = w.indexLines();
  assert.equal(lines.length, TOTAL);
  const linked = lines
    .map((line) => /\]\(entries\/(.+)\.md\)/.exec(line)[1])
    .sort();
  assert.deepEqual(
    linked,
    w
      .entryFiles()
      .map((file) => file.slice(0, -3))
      .sort(),
  );
  const journal = w.journalLines().map((line) => JSON.parse(line));
  assert.equal(journal.length, TOTAL);
  assert.equal(new Set(journal.map((record) => record.slug)).size, TOTAL);
});
