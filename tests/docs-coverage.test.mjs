import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { releaseRows } from "../src/installer/whats-new.mjs";
import { GATED_SKILLS } from "../payload/core/lib/state/program-consent.mjs";
import { packageVersion, repoRoot } from "./helpers/mca-fixture.mjs";

const read = (path) => readFileSync(join(repoRoot, path), "utf8");

function section(text, start, end) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `${start} is missing`);
  const to = text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `${end} is missing`);
  return text.slice(from, to);
}

async function cliUsage() {
  const lines = [];
  const code = await run(["--help"], { stdout: (line) => lines.push(line) });
  assert.equal(code, 0);
  return lines.join("\n").split("\n");
}

function commandBlocks(usage) {
  const blocks = new Map();
  let names = [];
  for (const line of usage) {
    const head = line.match(/^ {2}([a-z]+(?: \| [a-z]+)*)(?= |$)/);
    if (head !== null) {
      names = head[1].split(" | ");
      for (const name of names) blocks.set(name, "");
    }
    if (head !== null || /^ {5,}\S/.test(line)) {
      for (const name of names)
        blocks.set(name, `${blocks.get(name)}${line}\n`);
    }
  }
  return blocks;
}

function flagsOf(block) {
  return [
    ...new Set([...block.matchAll(/--([a-z][a-z-]*)/g)].map((m) => m[1])),
  ];
}

function engineVerbs() {
  const run = spawnSync(
    process.execPath,
    [join(repoRoot, "payload/core/bin/mca.mjs")],
    { encoding: "utf8" },
  );
  return [
    ...new Set(
      [...run.stderr.matchAll(/^(?:Usage: | {7})mca\.mjs ([a-z-]+)/gm)].map(
        (m) => m[1],
      ),
    ),
  ];
}

function doctorIds() {
  const files = [
    "src/installer/doctor.mjs",
    ...readdirSync(join(repoRoot, "payload/core/lib/doctor"))
      .filter((name) => name.endsWith(".mjs"))
      .map((name) => `payload/core/lib/doctor/${name}`),
  ];
  const ids = new Set(GATED_SKILLS.map((skill) => `${skill}-program`));
  for (const file of files) {
    const text = read(file);
    const pattern =
      /(?:\badd|\bpush|reportHooks)\(\s*(?:add,\s*)?"([a-z][a-z-]*)"|\bid:\s*"([a-z][a-z-]*)"/g;
    for (const match of text.matchAll(pattern)) ids.add(match[1] ?? match[2]);
  }
  return [...ids].sort();
}

const readme = read("README.md");
const install = read("INSTALL.md");
const contracts = read("docs/contracts.md");
const commandsTable = section(readme, "### Commands", "### Slash commands");
const doctorList = section(readme, "### Doctor checks", "### Roles, skills");
const doctorContract = section(contracts, "## 15. `doctor`", "## 16.");
const flagTable = section(install, "| Flag ", "\n\n");

test("every mca command is in README Commands", async () => {
  const blocks = commandBlocks(await cliUsage());
  assert.ok(blocks.size >= 9);
  for (const name of blocks.keys()) {
    assert.ok(
      commandsTable.includes(`\`mca ${name}`),
      `README.md Commands has no row for mca ${name}`,
    );
  }
});

test("every init flag is in README Commands and the INSTALL flag table", async () => {
  const flags = flagsOf(commandBlocks(await cliUsage()).get("init"));
  assert.ok(flags.length >= 10);
  for (const flag of flags) {
    assert.ok(
      commandsTable.includes(`--${flag}`),
      `README.md Commands does not name mca init --${flag}`,
    );
    assert.ok(
      flagTable.includes(`--${flag}`),
      `INSTALL.md flag table does not name mca init --${flag}`,
    );
  }
});

test("every mca.mjs command is in README Commands and contracts", () => {
  const verbs = engineVerbs();
  assert.ok(verbs.length >= 10);
  for (const verb of verbs) {
    assert.ok(
      commandsTable.includes(`mca.mjs ${verb}`),
      `README.md Commands has no row for mca.mjs ${verb}`,
    );
    assert.ok(
      contracts.includes(`mca.mjs ${verb}`),
      `docs/contracts.md does not name mca.mjs ${verb}`,
    );
  }
});

test("every doctor check id is in the README list and contracts section 15", () => {
  const ids = doctorIds();
  assert.ok(ids.length >= 20);
  for (const id of ids) {
    assert.ok(doctorList.includes(`\`${id}\``), `README.md doctor list: ${id}`);
    assert.ok(
      doctorContract.includes(`\`${id}\``),
      `contracts section 15: ${id}`,
    );
  }
});

test("the package version has a what's-new row once a release is the newest", () => {
  const [major, minor, patch] = packageVersion.split(".").map(Number);
  const rows = releaseRows().map((row) => row.version);
  const newest = rows.at(-1).split(".").map(Number);
  const ahead =
    major > newest[0] ||
    (major === newest[0] &&
      (minor > newest[1] || (minor === newest[1] && patch > newest[2])));
  const covered = rows.includes(`${major}.${minor}.${patch}`);
  assert.ok(
    covered || !ahead,
    `whats-new.mjs has no row for ${packageVersion}`,
  );
});
