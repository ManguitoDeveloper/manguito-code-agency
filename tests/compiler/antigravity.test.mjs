import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planSync } from "../../payload/core/lib/compiler/sync.mjs";
import { loadRoles } from "../../payload/core/lib/compiler/roles.mjs";
import {
  ALLOWED_TIERS,
  KNOWN_TOOLS,
  RESERVED_NAMES,
  renderRole,
} from "../../payload/core/lib/compiler/targets/antigravity.mjs";
import {
  fixtureCore,
  makeWorkspace,
  put,
  realCore,
} from "../helpers/compiler-fixture.mjs";

const defaults = JSON.parse(
  readFileSync(join(realCore, "defaults", "kit.json"), "utf8"),
);

function plan(workspace, kit) {
  return planSync({ workspace, coreDir: fixtureCore, kit });
}

function roleText(name) {
  return `---\nname: ${name}\ndescription: team role\ntier: fast\neffort: low\naccess: read-only\nalwaysOn: false\ntools: [read]\n---\n\nRead only.\n`;
}

function render(tier, value) {
  const role = {
    name: "x",
    data: { description: "d", tier, tools: ["read"] },
    body: "b",
  };
  const config = {
    ...defaults,
    tiers: { antigravity: { ...defaults.tiers.antigravity, [tier]: value } },
  };
  return renderRole(role, config).content;
}

test("exports the accepted tiers, reserved names and known tools", () => {
  assert.deepEqual(ALLOWED_TIERS, ["inherit", "flash_lite", "flash", "pro"]);
  assert.deepEqual(RESERVED_NAMES, [
    "self",
    "browser",
    "research",
    "deepagent",
    "review-agent",
  ]);
  for (const names of Object.values(defaults.tools.antigravity)) {
    for (const name of names) assert.ok(KNOWN_TOOLS.includes(name), name);
  }
  for (const legacy of ["grep_search", "find_by_name", "list_dir"]) {
    assert.ok(KNOWN_TOOLS.includes(legacy), legacy);
  }
});

test("shipped Antigravity tiers are inherit, inherit, flash", () => {
  assert.deepEqual(defaults.tiers.antigravity, {
    deep: "inherit",
    standard: "inherit",
    fast: "flash",
  });
  assert.equal("antigravity" in defaults.efforts, false);
});

for (const [value, written] of [
  ["inherit", "inherit"],
  ["flash_lite", "flash_lite"],
  ["flash", "flash"],
  ["pro", "pro"],
  ["Pro", "pro"],
]) {
  test(`tier value ${value} is accepted`, () => {
    assert.match(render("fast", value), new RegExp(`^model: ${written}$`, "m"));
  });
}

test("an empty tier value omits model", () => {
  assert.doesNotMatch(render("fast", ""), /^model:/m);
});

for (const value of ["gemini-4-neon-high", "bogus", " pro "]) {
  test(`tier value ${JSON.stringify(value)} fails naming the field`, () => {
    assert.throws(
      () => render("deep", value),
      /role x: tiers\.antigravity\.deep ".*" is not one of inherit, flash_lite, flash, pro/,
    );
  });
}

for (const [tier, main] of [
  ["deep", true],
  ["standard", false],
  ["fast", false],
]) {
  test(`${tier} role writes mainAgent ${main}`, () => {
    assert.match(
      render(tier, "inherit"),
      new RegExp(`^mainAgent: ${main}$`, "m"),
    );
  });
}

test("agent files carry no effort and the Model preamble", () => {
  const text = render("standard", "inherit");
  assert.doesNotMatch(text, /^effort:/m);
  assert.match(
    text,
    /Omit its `Model` argument and never pass `inherit`: each role file sets its own model\./,
  );
});

for (const name of [
  "research",
  "Self",
  "review-agent",
  "browser",
  "deepagent",
]) {
  test(`an overlay role named ${name} fails and names the file`, () => {
    const workspace = makeWorkspace({
      files: { [`.agents/overlay/roles/${name}.md`]: roleText(name) },
    });
    assert.throws(
      () => plan(workspace),
      new RegExp(`\\.agents/overlay/roles/${name}\\.md`),
    );
  });
}

test("a reserved overlay name is fine when Antigravity is disabled", () => {
  const workspace = makeWorkspace({
    kit: { harnesses: { antigravity: { enabled: false } } },
    files: { ".agents/overlay/roles/research.md": roleText("research") },
  });
  assert.doesNotThrow(() => plan(workspace));
});

test("no core role uses a reserved name", () => {
  const names = loadRoles(realCore, makeWorkspace()).map((r) => r.name);
  for (const name of names) {
    assert.equal(RESERVED_NAMES.includes(name.toLowerCase()), false, name);
  }
});

test("a deep overlay role is a main agent", () => {
  const workspace = makeWorkspace();
  put(
    workspace,
    ".agents/overlay/roles/auditor2.md",
    roleText("auditor2").replace("tier: fast", "tier: deep"),
  );
  const entry = plan(workspace).entries.find(
    (e) => e.path === ".agents/agents/auditor2/agent.md",
  );
  assert.match(entry.content, /^mainAgent: true$/m);
});
