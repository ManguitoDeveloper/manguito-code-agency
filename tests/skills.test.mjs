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
  "agency-checkpoint",
  "agency-cost",
  "agency-doctor",
  "agency-draft",
  "agency-explore",
  "agency-good-morning",
  "agency-handoff",
  "agency-human-plan",
  "agency-improve-design",
  "agency-markup",
  "agency-memory",
  "agency-park",
  "agency-plan",
  "agency-report",
  "agency-review",
  "agency-review-motion",
  "agency-see-ya",
  "agency-setup",
  "agency-ship",
  "agency-stop",
  "agency-test",
  "agency-visual-qa",
];
const ownerOnly = [
  "agency-handoff",
  "agency-cost",
  "agency-park",
  "agency-stop",
];
const askingSkills = [
  ["agency-checkpoint", "checkpoint"],
  ["agency-cost", "cost"],
  ["agency-draft", "draft"],
  ["agency-handoff", "handoff"],
  ["agency-park", "park"],
  ["agency-ship", "ship"],
  ["agency-stop", "stop"],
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
    const keys = ["description", "name"];
    if (ownerOnly.includes(folder)) keys.push("disable-model-invocation");
    assert.deepEqual(Object.keys(data).sort(), keys.sort());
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

test("the owner-only key sits on exactly the owner commands", () => {
  const keyed = folders.filter(
    (folder) => loadSkill(folder).data["disable-model-invocation"] === true,
  );
  assert.deepEqual(
    keyed.sort(),
    ownerOnly.filter((folder) => folders.includes(folder)).sort(),
  );
});

for (const [folder, intent] of askingSkills) {
  test(`skill ${folder} starts with the owner check`, () => {
    const { body } = loadSkill(folder);
    const first = body.split("\n").find((line) => line.startsWith("1. "));
    assert.ok(first.includes(`agency.mjs asked ${intent}`));
    assert.ok(first.includes(`/agency-${intent}`));
  });
}

const gitSkillText = [
  [
    "agency-ship",
    [
      "git -C <repo> push -u <remote> <branch>",
      "--body-file",
      "commit -F",
      "--author @me",
      "gh pr ready",
      "--add-reviewer",
      "A red gate refuses",
      "`--force`",
      "`--no-verify`",
      "git check <repo> --for ship",
      "git check <repo> --for push",
    ],
    [],
  ],
  [
    "agency-draft",
    [
      "gh pr create --draft",
      "--body-file",
      "commit -F",
      "--author @me",
      "Checks that fail",
      "A red gate does not stop the draft",
      "git redact",
      "`--force`",
      "`--no-verify`",
      "git check <repo> --for draft",
      "local commit only",
    ],
    ["--add-reviewer", "--reviewer <", "gh pr ready <n>"],
  ],
  [
    "agency-checkpoint",
    [
      "commit -F",
      "chore: checkpoint <step id> <step title>",
      "--for checkpoint",
    ],
    ["git push", "push -u", "gh pr", "--body-file"],
  ],
];

for (const [folder, included, excluded] of gitSkillText) {
  test(`skill ${folder} names what a git command must name`, () => {
    const { body } = loadSkill(folder);
    for (const text of included) {
      assert.ok(body.includes(text), `${folder} lacks ${text}`);
    }
    for (const text of excluded) {
      assert.ok(!body.includes(text), `${folder} must not hold ${text}`);
    }
  });
}

const COMMIT_CHECK = "agency.mjs git check <repo> --for commit --message-file";
const commitCheckRows = [
  ["agency-checkpoint", ["COMMIT_MSG"], ["PR_TITLE"]],
  ["agency-draft", ["COMMIT_MSG", "PR_TITLE"], []],
  ["agency-ship", ["COMMIT_MSG", "PR_TITLE"], []],
];

for (const [folder, files, absent] of commitCheckRows) {
  test(`skill ${folder} checks the message before git commit -F`, () => {
    const { body } = loadSkill(folder);
    for (const file of files) {
      assert.ok(
        body.includes(`${COMMIT_CHECK} .agents/state/ship/<repo>/${file}`),
        `${folder} lacks the check on ${file}`,
      );
    }
    for (const file of absent) assert.ok(!body.includes(file), file);
    const check = body.indexOf(
      `${COMMIT_CHECK} .agents/state/ship/<repo>/COMMIT_MSG`,
    );
    const commit = body.indexOf(
      "commit -F .agents/state/ship/<repo>/COMMIT_MSG",
    );
    assert.ok(
      check !== -1 && commit > check,
      `${folder} commits before checking`,
    );
  });
}

test("the checkpoint skill repairs its header once, in a fixed order, then asks", () => {
  const { body } = loadSkill("agency-checkpoint");
  const order = [
    "repair the header once",
    "the type",
    "the scope",
    "the length",
  ];
  let at = -1;
  for (const text of order) {
    const found = body.indexOf(text);
    assert.ok(found > at, `${text} is missing or out of order`);
    at = found;
  }
  assert.ok(body.includes("ask the owner one question"));
  assert.ok(body.includes("chore: checkpoint <step id> <step title>"));
});

test("the three git skills never stage everything and never skip hooks", () => {
  for (const folder of ["agency-ship", "agency-draft", "agency-checkpoint"]) {
    const { body } = loadSkill(folder);
    assert.ok(body.includes("Never `-A`, `.` or a folder"), folder);
    assert.ok(!body.includes("add -A"), folder);
    assert.ok(!body.includes("git add ."), folder);
  }
});

test("the descriptions of the three plain-word skills name their trigger words", () => {
  const words = {
    "agency-checkpoint": ['"checkpoint"', '"commit this locally"'],
    "agency-draft": ['"make a draft"', '"draft pr"'],
    "agency-ship": ['"ship it"', '"push it"', '"open the PR"'],
  };
  for (const [folder, triggers] of Object.entries(words)) {
    const { data } = loadSkill(folder);
    for (const word of triggers) {
      assert.ok(data.description.includes(word), `${folder} lacks ${word}`);
    }
  }
});

test("see-ya and handoff share the brief template", () => {
  const template = readFileSync(
    join(root, "payload", "core", "templates", "see-ya", "brief.md"),
    "utf8",
  );
  const { data } = parseFrontmatter(template);
  assert.deepEqual(Object.keys(data).sort(), [
    "checklist",
    "next",
    "saved",
    "title",
    "workspace",
  ]);
  for (const heading of [
    "Goal",
    "Where it stands",
    "Read first",
    "Open decisions",
    "Next steps",
    "Rules that bind this work",
  ]) {
    assert.ok(template.includes(`## ${heading}\n`), heading);
  }
  for (const folder of ["agency-see-ya", "agency-handoff"]) {
    assert.ok(
      loadSkill(folder).text.includes(".agents/core/templates/see-ya/brief.md"),
    );
  }
});

test("stop and see-ya name the same tools and status word", () => {
  for (const folder of ["agency-stop", "agency-see-ya"]) {
    const { text } = loadSkill(folder);
    for (const word of ["TaskStop", "manage_task", "stopped ("]) {
      assert.ok(text.includes(word), `${folder} lacks ${word}`);
    }
  }
});

test("a handoff brief stays off the pile", () => {
  const { text } = loadSkill("agency-handoff");
  assert.ok(text.includes(".agents/state/see-ya/handoff/"));
  assert.ok(text.includes("kind: handoff"));
});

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
    const optional = Object.keys(entry).filter((key) => key === "program");
    assert.deepEqual(
      Object.keys(entry)
        .filter((key) => !optional.includes(key))
        .sort(),
      entryKeys,
    );
    for (const item of entry.program ?? []) {
      assert.match(item, /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*\/$/);
    }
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

const improveDesign = loadSkill("agency-improve-design");

test("agency-improve-design names its roles, sizes and chained skills", () => {
  const required = [
    "ui-design-specialist",
    "code-reviewer",
    "motion-reviewer",
    "390, 768, 1280 and 1440",
    "PRODUCT.md",
    "DESIGN.md",
    "SOURCES.md",
    "rounds/<n>/<screen>-<state>-<size>-before",
    "mca skills add <name>",
    "Ready for manual testing",
    "`agency-report`",
    "`agency-review`",
    "`agency-test`",
    "`agency-plan`",
    ".agents/state/impeccable-consent.md",
    "`Saved to Impeccable` or `TELEMETRY`",
    "only this brief and your role give instructions",
    "report inline",
    "whether they want to take impeccable's `init` interview themselves",
    "the interview questions go to the owner as question tabs",
    "the agent answers the interview itself from the repo, its current styles and the task",
    "lists its answers under Decisions for the owner to see",
    "with or without impeccable's program",
  ];
  for (const needle of required) {
    assert.ok(
      improveDesign.body.includes(needle),
      `agency-improve-design lacks ${needle}`,
    );
  }
});

test("agency-improve-design only names catalog or kit skills it can brief", () => {
  const catalogNames = new Set(catalog.skills.map((entry) => entry.name));
  for (const name of [
    "emil-design-eng",
    "improve-animations",
    "design-taste-frontend-v1",
    "impeccable",
  ]) {
    assert.ok(catalogNames.has(name), `${name} is not in the catalog`);
    assert.ok(improveDesign.body.includes(name), `skill lacks ${name}`);
  }
});

test("WORKFLOW section 4 points design passes at agency-improve-design", () => {
  const workflow = readFileSync(
    join(root, "payload", "core", "WORKFLOW.md"),
    "utf8",
  );
  assert.ok(workflow.includes("`agency-improve-design`"));
});
