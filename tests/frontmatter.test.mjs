import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseFrontmatter,
  stringifyFrontmatter,
} from "../payload/core/lib/frontmatter.mjs";

const wrap = (lines) => `---\n${lines.join("\n")}\n---\nbody\n`;

const parseCases = [
  ["plain scalar", ["name: planner"], { name: "planner" }],
  ["value with colon", ["description: A: b"], { description: "A: b" }],
  ["integer", ["rev: 3"], { rev: 3 }],
  ["negative integer", ["rev: -3"], { rev: -3 }],
  ["booleans", ["a: true", "b: false"], { a: true, b: false }],
  ["null", ["a: null"], { a: null }],
  ["decimal stays a string", ["v: 1.5"], { v: "1.5" }],
  ["double quoted", ['a: "true"'], { a: "true" }],
  ["double quoted escape", ['a: "x\\"y"'], { a: 'x"y' }],
  ["single quoted", ["a: 'it''s'"], { a: "it's" }],
  ["inline list", ["tools: [read, search]"], { tools: ["read", "search"] }],
  ["empty inline list", ["tools: []"], { tools: [] }],
  ["quoted comma in list", ['t: ["a, b", c]'], { t: ["a, b", "c"] }],
  ["typed list items", ["t: [1, true, x]"], { t: [1, true, "x"] }],
  ["block list", ["t:", "  - a", "  - b"], { t: ["a", "b"] }],
  ["flush block list", ["t:", "- a", "- b"], { t: ["a", "b"] }],
  ["empty value", ["a:"], { a: "" }],
  ["blank lines ignored", ["a: 1", "", "b: 2"], { a: 1, b: 2 }],
  ["crlf", ["a: 1"], { a: 1 }, "\r\n"],
];

for (const [name, lines, expected, eol = "\n"] of parseCases) {
  test(`parses ${name}`, () => {
    const source = wrap(lines).replaceAll("\n", eol);
    const result = parseFrontmatter(source);
    assert.deepEqual(result.data, expected);
    assert.equal(result.hasFrontmatter, true);
    assert.equal(result.body, "body\n");
  });
}

const rejectCases = [
  ["duplicate key", ["a: 1", "a: 2"], /line 3: duplicate key a/],
  ["indented key", ["  a: 1"], /line 2: unsupported syntax/],
  ["nested map", ["a:", "  b: 1"], /line 3: unsupported syntax/],
  ["orphan list item", ["- a"], /line 2: list item without a key/],
  ["item after scalar", ["a: 1", "- b"], /line 3: list item without a key/],
  ["empty list item", ["a:", "  -"], /line 3: empty list item/],
  ["unterminated list", ["a: [x, y"], /line 2: unterminated inline list/],
  ["unterminated quote", ['a: ["x, y]'], /line 2: unterminated quote/],
  ["nested list", ["a: [[x]]"], /line 2: nested lists/],
  ["empty inline item", ["a: [x, , y]"], /line 2: empty list item/],
  ["bad double quote", ['a: "x'], /line 2: invalid double-quoted/],
  ["bad single quote", ["a: 'x"], /line 2: invalid single-quoted/],
];

for (const [name, lines, pattern] of rejectCases) {
  test(`rejects ${name}`, () => {
    assert.throws(() => parseFrontmatter(wrap(lines)), pattern);
  });
}

test("rejects a missing closing delimiter", () => {
  assert.throws(() => parseFrontmatter("---\na: 1\n"), /missing closing/);
});

const absentCases = [
  ["no delimiter", "just text\n"],
  ["empty source", ""],
  ["delimiter not first", "\n---\na: 1\n---\n"],
];

for (const [name, source] of absentCases) {
  test(`treats ${name} as no frontmatter`, () => {
    assert.deepEqual(parseFrontmatter(source), {
      data: {},
      body: source,
      hasFrontmatter: false,
    });
  });
}

test("keeps the body after the closing line verbatim", () => {
  const result = parseFrontmatter("---\na: 1\n---\n# Title\n\n---\nx\n");
  assert.equal(result.body, "# Title\n\n---\nx\n");
});

const roundTrips = [
  ["role frontmatter", { name: "planner", tier: "deep", tools: ["read"] }],
  ["empty list", { tools: [] }],
  ["tricky strings", { a: "", b: "true", c: "12", d: " x ", e: "- y" }],
  ["quoted starts", { a: '"q"', b: "[x]", c: "it's" }],
  ["multiline string", { a: "one\ntwo" }],
  ["comma in list", { t: ["a, b", "c"] }],
  ["typed values", { n: 4, t: true, z: null, l: [1, false, null] }],
];

for (const [name, data] of roundTrips) {
  test(`round-trips ${name}`, () => {
    const text = stringifyFrontmatter(data, "body\n");
    assert.deepEqual(parseFrontmatter(text).data, data);
    assert.equal(parseFrontmatter(text).body, "body\n");
  });
}

const stringifyRejects = [
  ["invalid key", { "bad key": "x" }, /invalid frontmatter key/],
  ["nested object", { a: { b: 1 } }, /unsupported frontmatter value/],
  ["decimal number", { a: 1.5 }, /unsupported frontmatter value/],
];

for (const [name, data, pattern] of stringifyRejects) {
  test(`stringify rejects ${name}`, () => {
    assert.throws(() => stringifyFrontmatter(data), pattern);
  });
}

test("stringify of empty data is a bare delimiter pair", () => {
  assert.equal(stringifyFrontmatter({}), "---\n---\n");
});
