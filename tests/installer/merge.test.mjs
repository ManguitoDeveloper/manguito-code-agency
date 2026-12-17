import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { onWindows } from "../helpers/platform.mjs";
import { ALLOW } from "../helpers/allow-rules.mjs";
import {
  mergeOwnedItems,
  releaseOwnedItems,
} from "../../src/installer/json-merge.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const quiet = ["init", "--yes", "--no-third-party"];

test("settings.json: kit keys merged, everything else and key order kept", async () => {
  const original = {
    model: "opus",
    permissions: { allow: ["Bash(git status)"] },
    enableAllProjectMcpServers: true,
    enabledMcpjsonServers: ["mine"],
    env: { A: "1" },
  };
  world.box.write(
    "ws/.claude/settings.json",
    `${JSON.stringify(original, null, 4)}\n`,
  );
  const result = await world.mca([...quiet, "--no-permissions"]);
  assert.equal(result.code, 0, result.err);
  const merged = world.json(".claude/settings.json");
  assert.deepEqual(Object.keys(merged), [
    "model",
    "permissions",
    "enableAllProjectMcpServers",
    "enabledMcpjsonServers",
    "env",
    "autoMemoryEnabled",
    "hooks",
  ]);
  assert.equal(merged.model, "opus");
  assert.deepEqual(merged.permissions, original.permissions);
  assert.equal(merged.enableAllProjectMcpServers, false);
  assert.deepEqual(merged.enabledMcpjsonServers, ["mine"]);
  assert.equal(merged.autoMemoryEnabled, false);
  assert.match(world.read(".claude/settings.json"), /^\{\n {2}"model"/);
  assert.equal(world.read(".claude/settings.json").endsWith("}\n"), true);
  const entry = world.entry(".claude/settings.json");
  assert.equal(entry.mode, "merged");
  assert.deepEqual(entry.keys, [
    "autoMemoryEnabled",
    "enableAllProjectMcpServers",
    "enabledMcpjsonServers",
  ]);
  assert.deepEqual(entry.prior, {
    enableAllProjectMcpServers: true,
    enabledMcpjsonServers: ["mine"],
  });
  assert.equal(
    readFileSync(join(world.ws, entry.backup), "utf8"),
    `${JSON.stringify(original, null, 4)}\n`,
  );
});

test("AGENTS.md and CLAUDE.md: block appended, outside text untouched, originals backed up", async () => {
  const agents = "# Team rules\n\nKeep this.\n";
  const claude = "Personal note\n";
  world.box.write("ws/AGENTS.md", agents);
  world.box.write("ws/CLAUDE.md", claude);
  await world.mca(quiet);
  for (const [file, original] of [
    ["AGENTS.md", agents],
    ["CLAUDE.md", claude],
  ]) {
    const text = world.read(file);
    assert.equal(
      text.startsWith(`${original}\n<!-- agency:begin -->\n`),
      true,
      file,
    );
    assert.equal(text.endsWith("<!-- agency:end -->\n"), true);
    const entry = world.entry(file);
    assert.equal(entry.mode, "merged");
    assert.equal(readFileSync(join(world.ws, entry.backup), "utf8"), original);
  }
  const edited = `Header\n\n${world.read("AGENTS.md")}\nFooter\n`;
  world.box.write("ws/AGENTS.md", edited);
  await world.mca(quiet);
  assert.equal(world.read("AGENTS.md"), edited);
});

test("comment-bearing JSON is left untouched and the snippet is printed", async () => {
  const jsonc = '{\n  // my settings\n  "model": "opus"\n}\n';
  world.box.write("ws/.claude/settings.json", jsonc);
  const result = await world.mca(quiet);
  assert.equal(result.code, 0, result.err);
  assert.equal(world.read(".claude/settings.json"), jsonc);
  assert.match(result.out, /Skipped \.claude\/settings\.json: not plain JSON/);
  assert.match(result.out, /Add this to \.claude\/settings\.json by hand/);
  assert.match(result.out, /"autoMemoryEnabled": false/);
  assert.match(result.out, /"enableAllProjectMcpServers": false/);
  assert.equal(world.entry(".claude/settings.json"), undefined);
  const again = await world.mca(quiet);
  assert.equal(world.read(".claude/settings.json"), jsonc);
  assert.match(again.out, /Add this to/);
});

test("same-name agents and skills that are not the kit's are skipped and reported", async () => {
  world.box.write(
    "ws/.claude/agents/explorer.md",
    "---\nname: explorer\n---\nmine\n",
  );
  world.box.mkdir("ws", ".claude", "skills", "agency-plan");
  world.box.write("ws/.claude/skills/agency-plan/SKILL.md", "mine");
  world.box.mkdir("ws", ".agents", "skills", "agency-test");
  world.box.write("ws/.agents/skills/agency-test/SKILL.md", "mine too");
  const result = await world.mca(quiet);
  assert.equal(result.code, 1);
  assert.equal(
    world.read(".claude/agents/explorer.md"),
    "---\nname: explorer\n---\nmine\n",
  );
  assert.equal(world.read(".claude/skills/agency-plan/SKILL.md"), "mine");
  assert.equal(
    lstatSync(
      join(world.ws, ".claude", "skills", "agency-plan"),
    ).isSymbolicLink(),
    false,
  );
  assert.equal(world.read(".agents/skills/agency-test/SKILL.md"), "mine too");
  assert.match(
    result.out,
    /Skipped \.claude\/agents\/explorer\.md: exists without generated-by/,
  );
  assert.match(
    result.out,
    /Skipped \.claude\/skills\/agency-plan: exists and is not a kit link/,
  );
  assert.match(
    result.out,
    /Skipped \.agents\/skills\/agency-test: exists and is not a kit link/,
  );
  assert.match(
    result.out,
    /Skipped \.claude\/skills\/agency-test: \.agents\/skills\/agency-test was skipped/,
  );
  assert.equal(world.entry(".claude/agents/explorer.md"), undefined);
  assert.equal(world.entry(".claude/skills/agency-plan"), undefined);
  if (!onWindows) {
    assert.equal(
      readlinkSync(join(world.ws, ".claude", "skills", "agency-memory")),
      "../../.agents/skills/agency-memory",
    );
  }
  assert.equal(result.code, 1);
});

test("unbalanced markers refuse the file, exit 1, and the rest still installs", async () => {
  const broken = "<!-- agency:begin -->\nhalf a block\n";
  world.box.write("ws/AGENTS.md", broken);
  const result = await world.mca(quiet);
  assert.equal(result.code, 1);
  assert.match(result.out, /Skipped AGENTS\.md: unbalanced/);
  assert.equal(world.read("AGENTS.md"), broken);
  assert.equal(world.exists(".claude/agents/planner.md"), true);
  assert.equal(world.entry("AGENTS.md"), undefined);
});

test("a locally edited generated file survives a plain re-init when upstream did not change", async () => {
  await world.mca(quiet);
  const path = ".claude/agents/planner.md";
  world.box.write(`ws/${path}`, `${world.read(path)}\nmy tweak\n`);
  const edited = world.read(path);
  const result = await world.mca(quiet);
  assert.equal(result.code, 0);
  assert.equal(world.read(path), edited);
  assert.doesNotMatch(result.out, /Conflict/);
  assert.equal(world.exists(`.agents/.upgrade/${path}.new`), false);
  assert.match(result.out, /No file changes\./);
});

const itemRows = [
  {
    label: "adds the desired rules after the user's, in order",
    current: { permissions: { allow: ["Bash(mine)"] } },
    desired: ["WebSearch", "Bash(pnpm lint *)"],
    previous: {},
    allow: ["Bash(mine)", "WebSearch", "Bash(pnpm lint *)"],
    items: ["WebSearch", "Bash(pnpm lint *)"],
    declined: [],
    removed: [],
  },
  {
    label: "creates the list and its parent when absent",
    current: {},
    desired: ["WebSearch"],
    previous: {},
    allow: ["WebSearch"],
    items: ["WebSearch"],
    declined: [],
    removed: [],
  },
  {
    label: "a rule the user had first is never owned",
    current: { permissions: { allow: ["WebSearch", "Bash(mine)"] } },
    desired: ["WebSearch"],
    previous: {},
    allow: ["WebSearch", "Bash(mine)"],
    items: [],
    declined: [],
    removed: [],
  },
  {
    label: "a user rule stays user's after later syncs",
    current: { permissions: { allow: ["WebSearch", "Bash(pnpm test *)"] } },
    desired: ["WebSearch", "Bash(pnpm test *)"],
    previous: { items: { [ALLOW]: ["Bash(pnpm test *)"] } },
    allow: ["WebSearch", "Bash(pnpm test *)"],
    items: ["Bash(pnpm test *)"],
    declined: [],
    removed: [],
  },
  {
    label: "a kit rule the user deleted is declined and not re-added",
    current: { permissions: { allow: ["Bash(mine)"] } },
    desired: ["WebSearch"],
    previous: { items: { [ALLOW]: ["WebSearch"] } },
    allow: ["Bash(mine)"],
    items: [],
    declined: ["WebSearch"],
    removed: [],
  },
  {
    label: "a declined rule stays declined on the next sync",
    current: { permissions: { allow: ["Bash(mine)"] } },
    desired: ["WebSearch"],
    previous: { declined: { [ALLOW]: ["WebSearch"] } },
    allow: ["Bash(mine)"],
    items: [],
    declined: ["WebSearch"],
    removed: [],
  },
  {
    label: "a rule no longer desired is removed, user rules stay in order",
    current: {
      permissions: { allow: ["Bash(a)", "WebSearch", "Bash(b)", "Bash(c)"] },
    },
    desired: [],
    previous: { items: { [ALLOW]: ["WebSearch", "Bash(c)"] } },
    allow: ["Bash(a)", "Bash(b)"],
    items: [],
    declined: [],
    removed: ["WebSearch", "Bash(c)"],
  },
  {
    label: "a duplicate of a kit rule loses only the last copy",
    current: { permissions: { allow: ["WebSearch", "Bash(x)", "WebSearch"] } },
    desired: [],
    previous: { items: { [ALLOW]: ["WebSearch"] } },
    allow: ["WebSearch", "Bash(x)"],
    items: [],
    declined: [],
    removed: ["WebSearch"],
  },
  {
    label: "duplicate desired rules are added once",
    current: { permissions: { allow: [] } },
    desired: ["WebSearch", "WebSearch"],
    previous: {},
    allow: ["WebSearch"],
    items: ["WebSearch"],
    declined: [],
    removed: [],
  },
  {
    label: "PowerShell forms with backslashes are plain strings",
    current: { permissions: { allow: [] } },
    desired: ["PowerShell(node .agents\\core\\bin\\agency.mjs doctor)"],
    previous: {},
    allow: ["PowerShell(node .agents\\core\\bin\\agency.mjs doctor)"],
    items: ["PowerShell(node .agents\\core\\bin\\agency.mjs doctor)"],
    declined: [],
    removed: [],
  },
  {
    label: "a list that is not an array is left alone",
    current: { permissions: { allow: "oops" } },
    desired: ["WebSearch"],
    previous: {},
    allow: "oops",
    items: [],
    declined: [],
    removed: [],
  },
  {
    label: "a parent that is not an object is not replaced",
    current: { permissions: "oops" },
    desired: ["WebSearch"],
    previous: {},
    allow: undefined,
    items: [],
    declined: [],
    removed: [],
  },
];

for (const row of itemRows) {
  test(`mergeOwnedItems: ${row.label}`, () => {
    const before = JSON.stringify(row.current);
    const result = mergeOwnedItems(
      row.current,
      ALLOW,
      row.desired,
      row.previous,
    );
    assert.equal(JSON.stringify(row.current), before);
    assert.deepEqual(result.value.permissions?.allow, row.allow);
    assert.deepEqual(result.items, row.items);
    assert.deepEqual(result.declined, row.declined);
    assert.deepEqual(result.removed, row.removed);
  });
}

test("releaseOwnedItems removes only recorded rules and prunes an emptied list", () => {
  const { value, removed } = releaseOwnedItems(
    { model: "opus", permissions: { allow: ["WebSearch"] } },
    ALLOW,
    { items: { [ALLOW]: ["WebSearch"] } },
  );
  assert.deepEqual(value, { model: "opus" });
  assert.deepEqual(removed, ["WebSearch"]);
});

test("releaseOwnedItems leaves a document without records untouched", () => {
  const current = { permissions: { allow: ["WebSearch"] } };
  const { value, removed } = releaseOwnedItems(current, ALLOW, {});
  assert.deepEqual(value, current);
  assert.deepEqual(removed, []);
});
