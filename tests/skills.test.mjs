import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "../payload/core/lib/frontmatter.mjs";
import { root } from "./helpers/genericity-patterns.mjs";

const skillsDir = join(root, "payload", "skills");
const catalog = JSON.parse(
  readFileSync(join(root, "payload", "core", "skills-catalog.json"), "utf8"),
);

const expectedSkills = [
  "agency-accessibility",
  "agency-doctor",
  "agency-explore",
  "agency-human-plan",
  "agency-markup",
  "agency-memory",
  "agency-plan",
  "agency-report",
  "agency-review",
  "agency-review-motion",
  "agency-setup",
  "agency-ship",
  "agency-test",
  "agency-visual-qa",
];
const requiredHeadings = ["When to use", "Steps"];
const stackTags = ["expo", "react-native", "web-ui", "ui"];
const entryKeys = [
  "autoInstall",
  "commit",
  "default",
  "license",
  "name",
  "path",
  "repo",
  "stacks",
];

function loadSkill(folder) {
  const text = readFileSync(join(skillsDir, folder, "SKILL.md"), "utf8");
  return { text, ...parseFrontmatter(text) };
}

const folders = readdirSync(skillsDir);

test("the skill set is exactly the expected one", () => {
  assert.deepEqual([...folders].sort(), expectedSkills);
});

test("every skill name starts with the agency prefix", () => {
  for (const folder of folders) {
    assert.match(folder, /^agency-[a-z]+(-[a-z]+)*$/);
  }
});

for (const folder of expectedSkills) {
  test(`skill ${folder} frontmatter`, () => {
    const { data } = loadSkill(folder);
    assert.deepEqual(Object.keys(data).sort(), ["description", "name"]);
    assert.equal(data.name, folder);
    assert.equal(typeof data.description, "string");
    assert.ok(data.description.length > 0);
    assert.ok(
      data.description.length <= 200,
      `${folder} description is ${data.description.length} characters`,
    );
  });

  test(`skill ${folder} headings`, () => {
    const { body } = loadSkill(folder);
    const headings = body
      .split("\n")
      .filter((line) => /^#{1,3} /.test(line))
      .map((line) => line.replace(/^#+ /, ""));
    assert.match(body, /^\s*# \S/m);
    for (const heading of requiredHeadings) {
      assert.ok(headings.includes(heading), `${folder} lacks "${heading}"`);
    }
  });
}

test("catalog has the supported schema", () => {
  assert.equal(catalog.schema, 1);
  assert.ok(Array.isArray(catalog.skills));
  assert.ok(catalog.skills.length > 0);
});

test("diagram-design is the only default skill, pinned and licensed", () => {
  const defaults = catalog.skills.filter((entry) => entry.default);
  assert.deepEqual(
    defaults.map((entry) => [
      entry.name,
      entry.repo,
      entry.path,
      entry.license,
    ]),
    [
      [
        "diagram-design",
        "cathrynlavery/diagram-design",
        "skills/diagram-design",
        "MIT",
      ],
    ],
  );
  assert.equal(defaults[0].commit, "c3865e1ff9fad11172e1fc3316ce6b30112c878e");
  assert.equal(defaults[0].autoInstall, true);
});

test("catalog names are unique", () => {
  const names = catalog.skills.map((entry) => entry.name);
  assert.equal(new Set(names).size, names.length);
});

for (const entry of catalog.skills) {
  test(`catalog entry ${entry.name} shape`, () => {
    assert.deepEqual(Object.keys(entry).sort(), entryKeys);
    assert.match(entry.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.match(entry.repo, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    assert.equal(typeof entry.path, "string");
    assert.ok(entry.path.length > 0);
    assert.ok(!entry.path.split("/").includes(".."));
    assert.ok(!entry.path.startsWith("/"));
    assert.match(entry.commit, /^[0-9a-f]{40}$/);
    assert.equal(typeof entry.license, "string");
    assert.ok(entry.license.length > 0);
    assert.equal(typeof entry.autoInstall, "boolean");
    assert.equal(typeof entry.default, "boolean");
    assert.ok(Array.isArray(entry.stacks));
    assert.equal(entry.stacks.length === 0, entry.default);
    for (const tag of entry.stacks) {
      assert.ok(stackTags.includes(tag), `unknown stack tag ${tag}`);
    }
  });
}
