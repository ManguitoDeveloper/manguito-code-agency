import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "../payload/core/lib/frontmatter.mjs";
import { root } from "./helpers/genericity-patterns.mjs";

const core = join(root, "payload", "core");
const kit = JSON.parse(
  readFileSync(join(root, "payload", "core", "defaults", "kit.json"), "utf8"),
);

const expectedRoles = [
  "api-engineer",
  "code-reviewer",
  "data-engineer",
  "data-ops-engineer",
  "db-engineer",
  "device-checker",
  "devops-engineer",
  "doc-writer",
  "explorer",
  "feature-engineer",
  "motion-reviewer",
  "planner",
  "qa-engineer",
  "security-auditor",
  "ui-design-specialist",
  "web-checker",
];
const alwaysOffRoles = [
  "explorer",
  "doc-writer",
  "code-reviewer",
  "security-auditor",
  "qa-engineer",
  "motion-reviewer",
  "web-checker",
  "device-checker",
];
const requiredKeys = [
  "name",
  "description",
  "tier",
  "effort",
  "access",
  "alwaysOn",
  "tools",
];
const accessLevels = ["read-only", "plans-only", "docs-only", "write"];
const writeTools = ["write", "edit"];

function loadRoles() {
  const dir = join(core, "roles");
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .map((file) => {
      const { data, body } = parseFrontmatter(
        readFileSync(join(dir, file), "utf8"),
      );
      return { file, data, body };
    });
}

const roles = loadRoles();

test("exactly the 16 canonical roles exist", () => {
  assert.deepEqual(roles.map((r) => r.data.name).sort(), expectedRoles);
  assert.deepEqual(
    roles.map((r) => r.file),
    expectedRoles.map((name) => `${name}.md`),
  );
});

for (const role of roles) {
  test(`${role.data.name}: frontmatter is valid`, () => {
    assert.deepEqual(
      requiredKeys.filter((key) => !(key in role.data)),
      [],
    );
    assert.equal(role.file, `${role.data.name}.md`);
    assert.ok(role.data.description.length <= 200);
    assert.ok(role.data.description.length > 0);
    assert.ok(role.data.tier in kit.tiers.claude);
    assert.ok(role.data.tier in kit.tiers.antigravity);
    assert.ok(role.data.effort in kit.efforts.claude);
    assert.ok(accessLevels.includes(role.data.access));
    assert.equal(typeof role.data.alwaysOn, "boolean");
    assert.ok(Array.isArray(role.data.tools));
    for (const tool of role.data.tools) {
      assert.ok(tool in kit.tools.claude, `unknown tool ${tool}`);
      assert.ok(tool in kit.tools.antigravity, `unknown tool ${tool}`);
    }
    assert.ok(role.body.trim().length > 0);
  });

  test(`${role.data.name}: access matches tools and alwaysOn`, () => {
    if (role.data.access === "read-only") {
      assert.deepEqual(
        role.data.tools.filter((tool) => writeTools.includes(tool)),
        [],
      );
      assert.equal(role.data.alwaysOn, false);
    }
    assert.equal(role.data.alwaysOn, !alwaysOffRoles.includes(role.data.name));
  });
}

test("read-only roles print their own report shape", () => {
  for (const role of roles.filter((r) => r.data.access === "read-only")) {
    assert.ok(role.body.includes("## Report"), role.data.name);
    assert.ok(role.body.includes("Gate: n/a"), role.data.name);
  }
});

test("scoped-access roles name their writes and their gate", () => {
  const scoped = roles.filter(
    (r) => !["read-only", "write"].includes(r.data.access),
  );
  assert.deepEqual(scoped.map((r) => r.data.name).sort(), [
    "doc-writer",
    "planner",
  ]);
  for (const role of scoped) {
    assert.ok(role.body.includes("## Writes"), role.data.name);
    assert.ok(role.body.includes("## Report"), role.data.name);
    assert.match(role.body, /Gate: n\/a \(/, role.data.name);
  }
});

test("doc-writer is a cheap docs-only role that never writes contract docs", () => {
  const role = roles.find((r) => r.data.name === "doc-writer");
  assert.equal(role.data.tier, "fast");
  assert.equal(role.data.effort, "low");
  assert.equal(role.data.access, "docs-only");
  assert.equal(Buffer.byteLength(role.data.description), 120);
  assert.deepEqual(
    role.data.tools.filter((tool) => ["web", "agents"].includes(tool)),
    [],
  );
  const writes = role.body.split("## Writes")[1].split("## Hard limits")[0];
  assert.ok(writes.includes("SECURITY.md"));
  assert.ok(writes.includes("docs/contracts.md"));
  assert.ok(role.body.includes("Gate: n/a (docs only)"));
});

test("always-on text stays under the byte budget", () => {
  const files = [
    join(core, "AGENTS.base.md"),
    ...readdirSync(join(core, "rules")).map((f) => join(core, "rules", f)),
  ];
  const total = files.reduce(
    (sum, file) => sum + Buffer.byteLength(readFileSync(file, "utf8")),
    0,
  );
  assert.ok(total < kit.budget.alwaysOnBytes, `${total} bytes`);
});

test("rules, workflow and templates exist", () => {
  const rules = readdirSync(join(core, "rules")).sort();
  assert.deepEqual(rules, [
    "coding-standards.md",
    "git.md",
    "memory.md",
    "reply-shape.md",
    "workflow.md",
  ]);
  const templates = readdirSync(join(core, "templates", "human-plan")).sort();
  assert.deepEqual(templates, [
    "CHECKLIST.md",
    "FINDINGS.md",
    "README.md",
    "TESTING.md",
    "flows.md",
    "next-paths.md",
  ]);
});

test("role sections the skills depend on exist", () => {
  const sections = [["code-reviewer", "## Design critique"]];
  for (const [name, heading] of sections) {
    const role = roles.find((r) => r.data.name === name);
    assert.ok(role.body.includes(heading), `${name}: ${heading}`);
  }
});
