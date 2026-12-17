import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RULE_NAMES,
  aiAttributionFindings,
  cleanupMessage,
  describeFindings,
  evaluateMessage,
  fixedExample,
  matchesCase,
  parseMessage,
  validRule,
} from "../../payload/core/lib/git/commit-rules.mjs";
import { root } from "../helpers/genericity-patterns.mjs";

function failing(message, rules, extra = {}) {
  const result = evaluateMessage(message, { rules, noAi: false, ...extra });
  return result.findings.map((finding) => `${finding.rule}:${finding.level}`);
}

const long = "x".repeat(40);
const ruleRows = [
  ["type-enum", [2, "always", ["feat", "fix"]], "feat: a", "chore: a"],
  ["type-enum", [2, "never", ["wip"]], "feat: a", "wip: a"],
  ["type-case", [2, "always", "lower-case"], "feat: a", "FEAT: a"],
  ["type-empty", [2, "never"], "feat: a", "just words"],
  ["type-empty", [2, "always"], "just words", "feat: a"],
  ["type-max-length", [2, "always", 4], "feat: a", "chore: a"],
  ["type-min-length", [2, "always", 4], "feat: a", "fix: a"],
  ["scope-enum", [2, "always", ["api"]], "feat(api): a", "feat(web): a"],
  ["scope-enum", [2, "always", ["api"]], "feat: a", "feat(api,web): a"],
  ["scope-enum", [2, "never", ["api"]], "feat(web): a", "feat(api): a"],
  ["scope-case", [2, "always", "lower-case"], "feat(api): a", "feat(API): a"],
  ["scope-empty", [2, "never"], "feat(x): a", "feat: a"],
  ["scope-empty", [2, "always"], "feat: a", "feat(x): a"],
  ["scope-max-length", [2, "always", 3], "feat(api): a", "feat(apis): a"],
  ["scope-min-length", [2, "always", 3], "feat(api): a", "feat(ap): a"],
  [
    "subject-case",
    [2, "never", ["sentence-case"]],
    "feat: add x",
    "feat: Add x",
  ],
  ["subject-case", [2, "always", "lower-case"], "feat: add x", "feat: Add x"],
  ["subject-empty", [2, "never"], "feat: a", "feat: "],
  ["subject-full-stop", [2, "never", "."], "feat: a", "feat: a."],
  ["subject-full-stop", [2, "always", "."], "feat: a.", "feat: a"],
  ["subject-max-length", [2, "always", 5], "feat: abc", "feat: abcdef"],
  ["subject-min-length", [2, "always", 3], "feat: abc", "feat: a"],
  ["subject-exclamation-mark", [2, "always"], "feat!: a", "feat: a"],
  ["subject-exclamation-mark", [2, "never"], "feat: a", "feat!: a"],
  ["header-case", [2, "always", "lower-case"], "feat: a", "feat: A"],
  ["header-full-stop", [2, "never", "."], "feat: a", "feat: a."],
  ["header-max-length", [2, "always", 10], "feat: a", "feat: abcdef"],
  ["header-min-length", [2, "always", 7], "feat: a", "fix: a"],
  ["header-trim", [2, "always"], "feat: a", " feat: a"],
  ["body-leading-blank", [2, "always"], "feat: a\n\nbody", "feat: a\nbody"],
  ["body-empty", [2, "never"], "feat: a\n\nbody", "feat: a"],
  ["body-empty", [2, "always"], "feat: a", "feat: a\n\nbody"],
  [
    "body-max-length",
    [2, "always", 10],
    "feat: a\n\nshort",
    `feat: a\n\n${long}`,
  ],
  [
    "body-max-line-length",
    [2, "always", 10],
    "feat: a\n\nshort\nlines",
    `feat: a\n\nok\n${long}`,
  ],
  [
    "body-max-line-length",
    [2, "always", 10],
    `feat: a\n\nhttps://example.com/${long}`,
    `feat: a\n\nsee https://example.com/${long}`,
  ],
  [
    "body-min-length",
    [2, "always", 3],
    "feat: a\n\nlong enough",
    "feat: a\n\nx",
  ],
  ["body-full-stop", [2, "always", "."], "feat: a\n\nbody.", "feat: a\n\nbody"],
  [
    "body-case",
    [2, "always", "lower-case"],
    "feat: a\n\nbody",
    "feat: a\n\nBody",
  ],
  [
    "footer-leading-blank",
    [2, "always"],
    "feat: a\n\nbody\n\nRefs #1",
    "feat: a\n\nbody\nCloses #1",
  ],
  ["footer-empty", [2, "never"], "feat: a\n\nRefs #1", "feat: a"],
  [
    "footer-max-length",
    [2, "always", 12],
    "feat: a\n\nRefs #1",
    `feat: a\n\nRefs #1 ${long}`,
  ],
  [
    "footer-max-line-length",
    [2, "always", 12],
    "feat: a\n\nRefs #1",
    `feat: a\n\nRefs #1 ${long}`,
  ],
  [
    "footer-min-length",
    [2, "always", 8],
    "feat: a\n\nRefs #1234",
    "feat: a\n\nA #1",
  ],
  ["references-empty", [2, "always"], "feat: a", "feat: a #12"],
  [
    "signed-off-by",
    [2, "always", "Signed-off-by:"],
    "feat: a\n\nSigned-off-by: x",
    "feat: a",
  ],
  [
    "trailer-exists",
    [2, "always", "Reviewed-by:"],
    "feat: a\n\nReviewed-by: x",
    "feat: a\n\nSigned-off-by: x",
  ],
];

test("every implemented rule has a row", () => {
  const covered = new Set(ruleRows.map(([name]) => name));
  for (const name of RULE_NAMES) assert.ok(covered.has(name), name);
});

for (const [name, entry, pass, fail] of ruleRows) {
  test(`${name} ${JSON.stringify(entry)}: passes ${JSON.stringify(pass)}`, () => {
    assert.deepEqual(failing(pass, { [name]: entry }), []);
  });
  test(`${name} ${JSON.stringify(entry)}: fails ${JSON.stringify(fail)}`, () => {
    assert.deepEqual(failing(fail, { [name]: entry }), [`${name}:2`]);
  });
}

test("level 1 warns and level 0 is off", () => {
  const entry = [1, "always", "lower-case"];
  assert.deepEqual(failing("FEAT: a", { "type-case": entry }), ["type-case:1"]);
  assert.deepEqual(failing("FEAT: a", { "type-case": [0] }), []);
});

const caseRows = [
  ["lower-case", ["add x", "x"], ["Add x", "ADD"]],
  ["upper-case", ["ADD X"], ["Add x", "add"]],
  ["camel-case", ["addX", "add"], ["add x", "AddX", "add-x"]],
  ["kebab-case", ["add-x", "add"], ["add x", "Add-x", "add_x"]],
  ["pascal-case", ["AddX", "Add"], ["addX", "add x"]],
  ["sentence-case", ["Add x", "Add"], ["add x", "Add X"]],
  ["snake-case", ["add_x", "add"], ["add-x", "add x", "Add_x"]],
  ["start-case", ["Add X", "Add"], ["add x", "Add x"]],
];

for (const [name, good, bad] of caseRows) {
  test(`case ${name}`, () => {
    for (const text of good) assert.ok(matchesCase(text, name), text);
    for (const text of bad) assert.ok(!matchesCase(text, name), text);
  });
}

test("case checks ignore quoted words and unclosed quotes stay linear", () => {
  assert.ok(matchesCase("add `Foo` and 'Bar' x", "lower-case"));
  const started = Date.now();
  matchesCase(`${"'".repeat(30000)}Add`, "lower-case");
  assert.ok(Date.now() - started < 500);
});

const headerRows = [
  ["feat(api)!: x", { type: "feat", scope: "api", subject: "x", bang: true }],
  ["feat: x", { type: "feat", scope: null, subject: "x", bang: false }],
  ["fix(): x", { type: "fix", scope: "", subject: "x", bang: false }],
  [
    "fix: add (x)",
    { type: "fix", scope: null, subject: "add (x)", bang: false },
  ],
  ["update stuff", { type: null, scope: null, subject: null, bang: false }],
  ["feat:x", { type: null, scope: null, subject: null, bang: false }],
];

for (const [header, expected] of headerRows) {
  test(`header parse: ${header}`, () => {
    const { type, scope, subject, bang } = parseMessage(header);
    assert.deepEqual({ type, scope, subject, bang }, expected);
  });
}

const footerRows = [
  ["feat: a\n\nbody\n\nBREAKING CHANGE: gone", "BREAKING CHANGE: gone", "body"],
  ["feat: a\n\nbody\n\nRefs #12", "Refs #12", "body"],
  [
    "feat: a\n\nbody\n\nSigned-off-by: x\nRefs #3",
    "Signed-off-by: x\nRefs #3",
    "body",
  ],
  [
    "feat: a\n\nfirst\nNote: only looks like a token\nmore",
    null,
    "first\nNote: only looks like a token\nmore",
  ],
  ["feat: a\n\nbody\nCloses #4", "Closes #4", "body"],
];

for (const [message, footer, body] of footerRows) {
  test(`footer split: ${JSON.stringify(message)}`, () => {
    const parsed = parseMessage(message);
    assert.equal(parsed.footer, footer);
    assert.equal(parsed.body, body);
  });
}

const cleanupRows = [
  ["whitespace", "\n\nfeat: a  \n\n\n\nbody\n\n", "feat: a\n\nbody\n"],
  ["strip", "feat: a\n# c\n\nbody\n", "feat: a\n\nbody\n"],
  ["verbatim", "feat: a  \n\n\nbody\n", "feat: a  \n\n\nbody\n"],
  [
    "scissors",
    "feat: a\n# ------------------------ >8 ------------------------\ndiff\n",
    "feat: a\n",
  ],
];

for (const [mode, input, expected] of cleanupRows) {
  test(`cleanup ${mode}`, () => {
    assert.equal(cleanupMessage(input, { mode }), expected);
  });
}

test("cleanup honours another comment character", () => {
  assert.equal(
    cleanupMessage("feat: a\n;c\n# kept\n", { mode: "strip", comment: ";" }),
    "feat: a\n# kept\n",
  );
});

const ignoredRows = [
  "Merge branch 'x' into y",
  'Revert "feat: x"',
  "revert feat: x",
  "fixup! feat: x",
  "squash! feat: x",
  "amend! feat: x",
  "Automatic merge of x",
  "Auto-merged a into b",
  "Merged a in b",
  "Merge remote-tracking branch 'o/x'",
];
const strict = { "type-empty": [2, "never"] };

for (const header of ignoredRows) {
  test(`default ignore: ${header}`, () => {
    assert.deepEqual(failing(header, strict), []);
    assert.deepEqual(failing(header, strict, { defaultIgnores: false }), [
      "type-empty:2",
    ]);
  });
}

const aiRows = [
  ["feat: a\n\nCo-authored-by: Claude <noreply@anthropic.com>", true],
  ["feat: a\n\nCo-Authored-By: Claude Sonnet <noreply@anthropic.com>", true],
  [
    "feat: a\n\nCo-authored-by: GitHub Copilot <c@users.noreply.github.com>",
    true,
  ],
  [
    "feat: a\n\nCo-authored-by: Dev <devin-ai-integration[bot]@users.noreply.github.com>",
    true,
  ],
  [
    "feat: a\n\nGenerated with [Claude Code](https://claude.com/claude-code)",
    true,
  ],
  ["feat: a\n\n\u{1F916} Generated with a tool", true],
  ["feat: a\n\nCo-authored-by: Sam Lee <sam@example.com>", false],
  ["feat: a\n\nGenerated with a template", false],
  ["feat: a\n\nthe claude word in body prose", false],
];

for (const [message, flagged] of aiRows) {
  test(`AI attribution ${flagged}: ${JSON.stringify(message)}`, () => {
    assert.equal(aiAttributionFindings(message).length > 0, flagged);
  });
}

const kitRules = JSON.parse(
  readFileSync(
    join(root, "payload", "core", "templates", "commitlint.json"),
    "utf8",
  ),
).rules;

const exampleRows = [
  ["Feat: add x.", "feat: add x"],
  ["feature: add x", "feat: add x"],
  ["bugfix(core): add x", "fix(core): add x"],
  ["doc: add x", "docs: add x"],
  ["tests: add x", "test: add x"],
  ["chores: add x", "chore: add x"],
  [
    "update stuff",
    "<one of: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert>: update stuff",
  ],
  [`feat: ${"word ".repeat(30)}`, `feat: ${"word ".repeat(18)}word`],
];

for (const [message, expected] of exampleRows) {
  test(`fixed example: ${JSON.stringify(message.slice(0, 30))}`, () => {
    const example = fixedExample(message, kitRules);
    assert.equal(example, expected);
    assert.ok(example.length <= 100);
  });
}

test("fixed example shows a required scope as <scope>", () => {
  assert.equal(
    fixedExample("feat: add x", { "scope-empty": [2, "never"] }),
    "feat(<scope>): add x",
  );
});

test("describeFindings names the rule, the source, the example and the hint", () => {
  const rules = { ...kitRules, "body-max-line-length": [2, "always", 10] };
  const message = `Feat: add x.\n\n${long}`;
  const result = evaluateMessage(message, { rules, noAi: true });
  const text = describeFindings(message, result, {
    rules,
    source: "the kit's template",
  });
  assert.match(text, /Commit message: type-case — type must be lower-case/);
  assert.match(text, /subject-full-stop/);
  assert.match(
    text,
    /\(rules from the kit's template\) Fixed example: feat: add x/,
  );
  assert.match(text, /Body lines wrapped at 10\./);
});

test("describeFindings lists five findings, then the rest as a count", () => {
  const rules = Object.fromEntries(
    [
      "type-empty",
      "subject-empty",
      "scope-empty",
      "body-empty",
      "footer-empty",
      "header-trim",
    ].map((name) => [name, [2, name === "header-trim" ? "never" : "always"]]),
  );
  const message = "feat(a): x\n\nbody\n\nRefs #1";
  const result = evaluateMessage(message, { rules, noAi: false });
  assert.ok(result.findings.length > 5);
  const text = describeFindings(message, result, { rules, source: "x" });
  assert.equal(
    text.split("\n").filter((line) => line.startsWith("Commit message:"))
      .length,
    5,
  );
  assert.match(text, /and \d+ more/);
});

test("the AI-attribution hint names the line to remove", () => {
  const message = "feat: a\n\nCo-authored-by: Claude <noreply@anthropic.com>";
  const result = evaluateMessage(message, { rules: null, noAi: true });
  const text = describeFindings(message, result, { rules: null, source: "x" });
  assert.match(
    text,
    /Remove the line "Co-authored-by: Claude <noreply@anthropic\.com>"/,
  );
});

const validRows = [
  ["type-enum", [2, "always", ["a"]], true],
  ["type-enum", [2, "always", "a"], false],
  ["type-enum", [0], true],
  ["nope-rule", [2, "always"], false],
  ["header-max-length", [2, "always", "100"], false],
  ["header-max-length", [3, "always", 100], false],
  ["header-max-length", [2, "sometimes", 100], false],
  ["subject-case", [2, "never", ["start-case", "weird"]], false],
  ["subject-case", [2, "never", "start-case"], true],
  ["signed-off-by", [2, "always", ""], false],
  ["type-empty", "never", false],
];

for (const [name, entry, expected] of validRows) {
  test(`validRule ${name} ${JSON.stringify(entry)} is ${expected}`, () => {
    assert.equal(validRule(name, entry), expected);
  });
}

test("evaluating a 64 KiB message full of newlines and quotes stays fast", () => {
  const message = `feat: a\n\n${"'\"`\n".repeat(16000)}`;
  const started = Date.now();
  evaluateMessage(message, { rules: kitRules, noAi: true });
  assert.ok(Date.now() - started < 1000);
});

const everyday = [
  "feat: add the login screen",
  "fix(api): handle a missing header",
  "feat(ui)!: rename the button prop",
  "chore: bump dependencies",
  "docs: explain the setup",
  "refactor(core): split the parser",
  "perf: skip a second read",
  "test(hooks): cover the empty case",
  "ci: cache the install",
  "build: pin the node version",
  "style: format the file",
  "revert: undo the rename",
  "fix: trim the value\n\nThe value kept a trailing space that broke the match.",
  "feat: add export\n\nBREAKING CHANGE: the old flag is gone",
  "fix: stop the loop\n\nRefs: #12",
  "feat: add x\n\nBody line one.\nBody line two.\n\nCloses #4",
  "feat: add x\n\nCo-authored-by: Sam Lee <sam@example.com>",
  "fix: handle 'quotes' and \"double\" ones",
  "feat: Add the thing",
  "chore(deps): update a package",
  `feat: ${"a".repeat(90)}`,
];

test("everyday conventional messages pass the kit's template with no finding", () => {
  for (const message of everyday) {
    const result = evaluateMessage(message, { rules: kitRules, noAi: true });
    assert.deepEqual(result.findings, [], message);
  }
});

test("the template holds only known rules at levels 0 to 2 and no scope list", () => {
  for (const [name, entry] of Object.entries(kitRules)) {
    assert.ok(validRule(name, entry), name);
    assert.ok(RULE_NAMES.includes(name), name);
  }
  assert.ok(!("scope-enum" in kitRules));
  assert.ok(!("scope-empty" in kitRules));
});
