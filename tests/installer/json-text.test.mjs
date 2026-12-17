import { test } from "node:test";
import assert from "node:assert/strict";
import { removeJsonKey } from "../../src/installer/json-text.mjs";

const PATH = ["permissions", "defaults"];

const ROWS = [
  [
    "a middle member keeps the next member's indent",
    '{\n    "a": 1,\n    "permissions": { "defaults": "on" },\n    "b": 2\n}\n',
    '{\n    "a": 1,\n    "b": 2\n}\n',
  ],
  [
    "a last member takes the comma before it",
    '{\t"a":1,\t"permissions":{"defaults":"on"}\t}',
    '{\t"a":1\t}',
  ],
  [
    "the first member",
    '{ "permissions" : { "defaults" : "on" } , "a" : [1,\n 2] }',
    '{ "a" : [1,\n 2] }',
  ],
  [
    "a sibling inside permissions stays",
    '{\n\t"permissions": {\n\t\t"defaults": "on",\n\t\t"other": 1\n\t}\n}',
    '{\n\t"permissions": {\n\t\t"other": 1\n\t}\n}',
  ],
  [
    "the last of two siblings inside permissions",
    '{"permissions":{"other":{"defaults":"x"},"defaults":"on"},"b":1}',
    '{"permissions":{"other":{"defaults":"x"}},"b":1}',
  ],
  [
    "an escaped key",
    '{"a":1,"permissions":{"defaul\\u0074s":"on"},"b":2}',
    '{"a":1,"b":2}',
  ],
  [
    "strings that look like structure",
    '{"a":"},\\"permissions\\":","permissions":{"defaults":"}"},"b":"{"}',
    '{"a":"},\\"permissions\\":","b":"{"}',
  ],
];

for (const [name, text, expected] of ROWS) {
  test(`removeJsonKey: ${name}`, () => {
    const result = removeJsonKey(text, PATH, JSON.parse(expected));
    assert.equal(result, expected);
  });
}

const REFUSED = [
  [
    "a duplicate parent key",
    '{"permissions":{"defaults":"on"},"permissions":{"defaults":"off"},"b":1}',
  ],
  [
    "a duplicate leaf key",
    '{"permissions":{"defaults":"on","defaults":"off"},"b":1}',
  ],
  ["a missing key", '{"permissions":{"other":1},"b":1}'],
  ["a root that would be empty", '{"permissions":{"defaults":"on"}}'],
  ["a parent that is not an object", '{"permissions":[1],"b":1}'],
  ["text that is not JSON", "{"],
];

for (const [name, text] of REFUSED) {
  test(`removeJsonKey refuses ${name}`, () => {
    assert.equal(removeJsonKey(text, PATH, {}), null);
  });
}

test("removeJsonKey refuses a result that differs from the expected value", () => {
  const text = '{"a":1,"permissions":{"defaults":"on"},"b":2}';
  assert.equal(removeJsonKey(text, PATH, { a: 1 }), null);
});

test("removeJsonKey survives a deeply nested document", () => {
  const deep = `{"x":${"[".repeat(100000)}${"]".repeat(100000)},"permissions":{"defaults":"on"},"b":1}`;
  assert.equal(removeJsonKey(deep, PATH, {}), null);
});
