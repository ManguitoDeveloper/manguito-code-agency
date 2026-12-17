import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  commitHookInstalled,
  findRepoRoot,
  loadCommitConfig,
} from "../../payload/core/lib/git/commit-config.mjs";
import { parseYamlSubset } from "../../payload/core/lib/git/yaml-subset.mjs";
import {
  coreDir,
  kitWith,
  plantHook,
  repoWith,
} from "../helpers/commit-repo.mjs";
import { posixOnly } from "../helpers/platform.mjs";
import { makeTempDir } from "../helpers/temp-dir.mjs";

const RULES = { "type-enum": [2, "always", ["feat", "fix"]] };
const RULES_JSON = JSON.stringify({ rules: RULES });
const YAML_RULES = [
  "rules:",
  "  type-enum:",
  "    - 2",
  "    - always",
  "    - [feat, fix]",
  "",
].join("\n");

function load(files, git = {}) {
  return loadCommitConfig({
    repoDir: repoWith(files),
    kit: kitWith(git),
    coreDir,
  });
}

const staticRows = [
  [
    "package.json commitlint key",
    { "package.json": JSON.stringify({ commitlint: { rules: RULES } }) },
    "package.json",
  ],
  [".commitlintrc as JSON", { ".commitlintrc": RULES_JSON }, ".commitlintrc"],
  [".commitlintrc as YAML", { ".commitlintrc": YAML_RULES }, ".commitlintrc"],
  [
    ".commitlintrc.json",
    { ".commitlintrc.json": RULES_JSON },
    ".commitlintrc.json",
  ],
  [
    ".commitlintrc.yml",
    { ".commitlintrc.yml": YAML_RULES },
    ".commitlintrc.yml",
  ],
  [
    ".commitlintrc.yaml",
    { ".commitlintrc.yaml": YAML_RULES },
    ".commitlintrc.yaml",
  ],
];

for (const [label, files, file] of staticRows) {
  test(`config: ${label} is static and replaces the template`, () => {
    const config = load(files);
    assert.equal(config.kind, "static");
    assert.equal(config.source, "repo");
    assert.equal(config.file, file);
    assert.deepEqual(config.rules, RULES);
    assert.match(config.label, new RegExp(`/${file.replace(".", "\\.")}$`));
  });
}

test("config: no config uses the kit's template", () => {
  const config = load({});
  assert.equal(config.kind, "static");
  assert.equal(config.source, "template");
  assert.equal(config.label, "the kit's template");
  assert.deepEqual(config.rules["header-max-length"], [2, "always", 100]);
  assert.equal(config.noAi, true);
});

test("config: rules.git.commitRules overlays the template rule by rule", () => {
  const config = load(
    {},
    {
      commitRules: {
        "header-max-length": [2, "always", 72],
        "type-enum": [0],
        nope: [2],
      },
    },
  );
  assert.deepEqual(config.rules["header-max-length"], [2, "always", 72]);
  assert.deepEqual(config.rules["type-enum"], [0]);
  assert.ok(!("nope" in config.rules));
  assert.deepEqual(config.notes, [
    "rules.git.commitRules.nope is not a valid rule",
  ]);
});

test("config: the overlay does not touch a repo's own config", () => {
  const config = load(
    { ".commitlintrc.json": RULES_JSON },
    { commitRules: { "type-enum": [0] } },
  );
  assert.deepEqual(config.rules, RULES);
});

test("config: conventionalCommits off leaves no rules, only the AI lines", () => {
  const config = load(
    {},
    { conventionalCommits: false, noAiAttribution: false },
  );
  assert.equal(config.rules, null);
  assert.equal(config.noAi, false);
});

test("config: conventionalCommits off does not switch off a repo's own config", () => {
  const config = load(
    { ".commitlintrc.json": RULES_JSON },
    { conventionalCommits: false },
  );
  assert.deepEqual(config.rules, RULES);
});

const extendsRows = [
  ["a string", JSON.stringify({ extends: "@commitlint/config-conventional" })],
  [
    "a one-item list",
    JSON.stringify({ extends: ["@commitlint/config-conventional"] }),
  ],
];

for (const [label, text] of extendsRows) {
  test(`config: extends the conventional config as ${label}`, () => {
    const config = load({ ".commitlintrc.json": text });
    assert.equal(config.kind, "static");
    assert.deepEqual(config.rules["type-enum"][2].slice(0, 3), [
      "build",
      "chore",
      "ci",
    ]);
    assert.deepEqual(config.rules["header-max-length"], [2, "always", 100]);
  });
}

test("config: an explicit rule overrides the extends table rule by rule", () => {
  const config = load({
    ".commitlintrc.json": JSON.stringify({
      extends: ["@commitlint/config-conventional"],
      rules: { "header-max-length": [2, "always", 50] },
    }),
  });
  assert.deepEqual(config.rules["header-max-length"], [2, "always", 50]);
  assert.deepEqual(config.rules["body-max-line-length"], [2, "always", 100]);
});

test("config: extends in a YAML list and defaultIgnores false", () => {
  const config = load({
    ".commitlintrc.yml":
      "extends:\n  - '@commitlint/config-conventional'\ndefaultIgnores: false\n",
  });
  assert.equal(config.kind, "static");
  assert.equal(config.defaultIgnores, false);
});

const codeRows = [
  ["commitlint.config.js", { "commitlint.config.js": "module.exports = {};" }],
  [
    "commitlint.config.cjs",
    { "commitlint.config.cjs": "module.exports = {};" },
  ],
  ["commitlint.config.mjs", { "commitlint.config.mjs": "export default {};" }],
  ["commitlint.config.ts", { "commitlint.config.ts": "export default {};" }],
  [".commitlintrc.js", { ".commitlintrc.js": "module.exports = {};" }],
  [
    "another extends",
    { ".commitlintrc.json": JSON.stringify({ extends: ["@scope/other"] }) },
  ],
  [
    "two extends",
    {
      ".commitlintrc.json": JSON.stringify({
        extends: ["@commitlint/config-conventional", "x"],
      }),
    },
  ],
  [
    "a parserPreset",
    {
      ".commitlintrc.json": JSON.stringify({ parserPreset: "x", rules: RULES }),
    },
  ],
  [
    "plugins",
    { ".commitlintrc.json": JSON.stringify({ plugins: ["x"], rules: RULES }) },
  ],
  [
    "an unknown rule name",
    {
      ".commitlintrc.json": JSON.stringify({
        rules: { "scope-from-folders": [2, "always"] },
      }),
    },
  ],
  [
    "a malformed rule",
    {
      ".commitlintrc.json": JSON.stringify({
        rules: { "type-enum": "always" },
      }),
    },
  ],
  ["a JSON syntax error", { ".commitlintrc.json": "{ nope" }],
  [
    "a YAML anchor",
    { ".commitlintrc.yml": "rules: &r\n  type-empty: [2, never]\n" },
  ],
  [
    "a YAML block scalar",
    { ".commitlintrc.yml": "rules:\n  type-empty: |\n    x\n" },
  ],
  ["a YAML tag", { ".commitlintrc.yml": "rules: !!map {}\n" }],
  [
    "a YAML flow map",
    { ".commitlintrc.yml": "rules: { type-empty: [2, never] }\n" },
  ],
];

for (const [label, files] of codeRows) {
  test(`config: ${label} is code`, () => {
    const config = load(files);
    assert.equal(config.kind, "code");
    assert.equal(config.rules, null);
    assert.equal(config.source, "repo");
  });
}

test("config: the first file in commitlint's search order wins", () => {
  const config = load({
    "package.json": JSON.stringify({
      commitlint: { rules: { "type-empty": [2, "never"] } },
    }),
    ".commitlintrc.json": RULES_JSON,
  });
  assert.equal(config.file, "package.json");
  assert.deepEqual(config.rules, { "type-empty": [2, "never"] });
});

test("config: a package.json without the key falls through to the next file", () => {
  const config = load({
    "package.json": JSON.stringify({ name: "x" }),
    ".commitlintrc.json": RULES_JSON,
  });
  assert.equal(config.file, ".commitlintrc.json");
});

test("config: a code file earlier in the order stops the search", () => {
  const config = load({
    ".commitlintrc.js": "module.exports = {};",
    "commitlint.config.js": "module.exports = {};",
    ".commitlintrc.json": RULES_JSON,
  });
  assert.equal(config.kind, "static");
  assert.equal(config.file, ".commitlintrc.json");
});

test("config: a config file over 256 KiB is code and never read", () => {
  const dir = repoWith({ ".commitlintrc.json": "{}" });
  truncateSync(join(dir, ".commitlintrc.json"), 256 * 1024 + 1);
  const config = loadCommitConfig({ repoDir: dir, kit: kitWith(), coreDir });
  assert.equal(config.kind, "code");
});

test(
  "config: a link in place of a config file is code and never read",
  posixOnly("symlink"),
  () => {
    const dir = repoWith({ "real.json": RULES_JSON });
    symlinkSync(join(dir, "real.json"), join(dir, ".commitlintrc.json"));
    const config = loadCommitConfig({ repoDir: dir, kit: kitWith(), coreDir });
    assert.equal(config.kind, "code");
  },
);

test(
  "config: a FIFO in place of a config file is code and never blocks",
  posixOnly("mkfifo"),
  () => {
    const dir = repoWith({});
    execFileSync("mkfifo", [join(dir, ".commitlintrc.json")]);
    const config = loadCommitConfig({ repoDir: dir, kit: kitWith(), coreDir });
    assert.equal(config.kind, "code");
  },
);

test("config: a JS config with a side effect is never run", () => {
  const dir = repoWith({});
  const marker = join(dir, "ran.txt");
  writeFileSync(
    join(dir, "commitlint.config.js"),
    `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x");\nmodule.exports = {};\n`,
  );
  const config = loadCommitConfig({ repoDir: dir, kit: kitWith(), coreDir });
  assert.equal(config.kind, "code");
  assert.equal(existsSync(marker), false);
});

test("config: a repo root is found by walking up to .git", () => {
  const dir = repoWith({});
  mkdirSync(join(dir, "a", "b"), { recursive: true });
  assert.equal(findRepoRoot(join(dir, "a", "b")), dir);
  assert.equal(findRepoRoot(makeTempDir("mca-nogit-")), null);
});

const yamlRows = [
  ["a map", "a: 1\nb: x\n", { a: 1, b: "x" }],
  [
    "a flow list",
    "a: [1, two, 'three', \"four\"]\n",
    { a: [1, "two", "three", "four"] },
  ],
  ["nested flow lists", "a: [[1, 2], [3]]\n", { a: [[1, 2], [3]] }],
  ["a block list", "a:\n  - 1\n  - x\n", { a: [1, "x"] }],
  ["a list at the key's indent", "a:\n- 1\n- 2\n", { a: [1, 2] }],
  ["nested maps", "a:\n  b:\n    c: true\n", { a: { b: { c: true } } }],
  ["comments", "# top\na: 1 # tail\nb: 'x # kept'\n", { a: 1, b: "x # kept" }],
  ["a leading document marker", "---\na: 1\n", { a: 1 }],
  ["null forms", "a: ~\nb: null\nc:\n", { a: null, b: null, c: null }],
  ["quoted keys", "'a b': 1\n", { "a b": 1 }],
  ["an empty document", "# nothing\n", {}],
];

for (const [label, text, expected] of yamlRows) {
  test(`yaml subset: ${label}`, () => {
    const parsed = parseYamlSubset(text);
    assert.equal(parsed.ok, true);
    assert.deepEqual(JSON.parse(JSON.stringify(parsed.value)), expected);
  });
}

const yamlOutside = [
  ["an anchor", "a: &x 1\n"],
  ["an alias", "a: *x\n"],
  ["a tag", "a: !!str x\n"],
  ["a literal block", "a: |\n  x\n"],
  ["a folded block", "a: >\n  x\n"],
  ["a flow map", "a: {b: 1}\n"],
  ["a tab", "a:\n\tb: 1\n"],
  ["a duplicate key", "a: 1\na: 2\n"],
  ["a proto key", "__proto__: 1\n"],
  ["a second document", "a: 1\n---\nb: 2\n"],
  ["a float", "a: 1.5\n"],
  ["a hex number", "a: 0x10\n"],
  ["a list of maps", "a:\n  - b: 1\n"],
  ["an unclosed quote", "a: 'x\n"],
  ["a bad escape", 'a: "\\q"\n'],
  ["deep nesting", `${"a: [".repeat(1)}${"[".repeat(20)}${"]".repeat(20)}]\n`],
  ["a complex key", "? a\n: b\n"],
];

for (const [label, text] of yamlOutside) {
  test(`yaml subset: ${label} is outside`, () => {
    assert.equal(parseYamlSubset(text).ok, false);
  });
}

test("yaml subset: a 4,900-line file reads in linear time", () => {
  const lines = [];
  for (let at = 0; at < 4900; at += 1)
    lines.push(`k${at}: [a, b, 'c d', ${at}]`);
  const started = Date.now();
  const parsed = parseYamlSubset(`${lines.join("\n")}\n`);
  assert.equal(parsed.ok, true);
  assert.ok(Date.now() - started < 1000);
});

test("yaml subset: a 30k-character quoted scalar is quick", () => {
  const started = Date.now();
  parseYamlSubset(`a: '${"'' ".repeat(10000)}'\n`);
  assert.ok(Date.now() - started < 200);
});

test(
  "hook: core.hooksPath with an executable commit-msg",
  posixOnly("exec bit"),
  () => {
    const dir = repoWith({}, { git: true });
    execFileSync("git", ["-C", dir, "config", "core.hooksPath", ".husky/_"]);
    assert.equal(commitHookInstalled(dir), false);
    plantHook(dir, ".husky/_/commit-msg");
    assert.equal(commitHookInstalled(dir), true);
  },
);

test("hook: .git/hooks/commit-msg executable", posixOnly("exec bit"), () => {
  const dir = repoWith({}, { git: true });
  plantHook(dir, ".git/hooks/commit-msg");
  assert.equal(commitHookInstalled(dir), true);
});

const noHook = [
  ["only a sample", ".git/hooks/commit-msg.sample", true],
  ["a file that is not executable", ".git/hooks/commit-msg", false],
];

for (const [label, rel, executable] of noHook) {
  test(`hook: ${label} is not an installed hook`, posixOnly("exec bit"), () => {
    const dir = repoWith({}, { git: true });
    plantHook(dir, rel, { executable });
    assert.equal(commitHookInstalled(dir), false);
  });
}

test("hook: a hooksPath that points nowhere is not an installed hook", () => {
  const dir = repoWith({}, { git: true });
  execFileSync("git", ["-C", dir, "config", "core.hooksPath", "missing"]);
  assert.equal(commitHookInstalled(dir), false);
});
