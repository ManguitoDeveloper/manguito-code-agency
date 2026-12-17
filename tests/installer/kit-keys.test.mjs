import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { makeWorld } from "../helpers/mca-fixture.mjs";
import { quiet } from "../helpers/foreign-core.mjs";
import { loadKit, mergeKit } from "../../payload/core/lib/compiler/kit.mjs";

let world;

beforeEach(() => {
  world = makeWorld();
});

afterEach(() => world.cleanup());

const KEY_ROWS = [
  [
    "__proto__ at the top",
    '{"schema":1,"__proto__":{"gates":{"guard":{"enabled":false}}}}',
  ],
  ["constructor in a section", '{"schema":1,"gates":{"constructor":{"x":1}}}'],
  [
    "prototype deep in a section",
    '{"schema":1,"tools":{"claude":{"prototype":[]}}}',
  ],
  [
    "__proto__ inside permissions",
    '{"schema":1,"permissions":{"__proto__":{"defaults":"on"}}}',
  ],
  [
    "__proto__ inside a list entry",
    '{"schema":1,"connectors":[{"name":"a","__proto__":{}}]}',
  ],
];

for (const [label, text] of KEY_ROWS) {
  test(`MCA-98: init refuses a kit.json with ${label}`, async () => {
    world.box.write("ws/.agents/kit.json", text);
    const result = await world.mca([...quiet, "--trust-kit-json"]);
    assert.equal(result.code, 1);
    assert.match(result.err, /KIT_INVALID/);
    assert.equal(world.exists(".agents/kit.lock.json"), false);
  });

  test(`MCA-98: the engine refuses to load a kit.json with ${label}`, () => {
    world.box.write("ws/.agents/kit.json", text);
    assert.throws(() => loadKit(world.ws), /not allowed/);
  });
}

test("MCA-98: merging an overlay with a forbidden key throws and pollutes nothing", () => {
  const over = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.throws(() => mergeKit({ a: 1 }, over), /not allowed/);
  assert.equal({}.polluted, undefined);
});
