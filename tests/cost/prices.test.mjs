import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  costOf,
  defaultPricesPath,
  loadPrices,
  priceFor,
} from "../../payload/core/lib/cost/prices.mjs";

const RATES = {
  input: 1,
  output: 2,
  cacheRead: 0.1,
  cacheWrite5m: 1.25,
  cacheWrite1h: 2,
};
const usage = {
  input: 1e6,
  output: 0,
  cacheRead: 0,
  cache5m: 0,
  cache1h: 0,
  fast: false,
};

describe("the price table", () => {
  const table = JSON.parse(readFileSync(defaultPricesPath, "utf8"));

  test("it is dated and cites its source", () => {
    assert.match(table.asOf, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(
      table.source,
      "https://platform.claude.com/docs/en/about-claude/pricing",
    );
  });

  test("every model has all five rates as non-negative numbers", () => {
    for (const [id, entry] of Object.entries(table.models)) {
      for (const key of [
        "input",
        "output",
        "cacheRead",
        "cacheWrite5m",
        "cacheWrite1h",
      ]) {
        assert.ok(
          Number.isFinite(entry[key]) && entry[key] >= 0,
          `${id} ${key}`,
        );
      }
      assert.ok(
        entry.cacheWrite5m >= entry.input &&
          entry.cacheWrite1h >= entry.cacheWrite5m,
        id,
      );
    }
  });

  test("it loads without ignored entries", () => {
    const prices = loadPrices(null);
    assert.equal(prices.models.size, Object.keys(table.models).length);
    assert.deepEqual(prices.ignored, []);
    assert.equal(prices.asOf, table.asOf);
  });
});

describe("workspace overrides", () => {
  const cases = [
    [
      "a valid entry replaces the shipped one",
      { "claude-opus-5-5": RATES },
      1,
      [],
    ],
    ["a new model is added", { "claude-new-1": RATES }, 1, []],
    [
      "a missing rate is ignored",
      { "claude-new-1": { input: 1 } },
      0,
      ["claude-new-1"],
    ],
    [
      "a negative rate is ignored",
      { "claude-new-1": { ...RATES, input: -1 } },
      0,
      ["claude-new-1"],
    ],
    [
      "a string rate is ignored",
      { "claude-new-1": { ...RATES, output: "2" } },
      0,
      ["claude-new-1"],
    ],
    ["an odd model id is ignored", { "Bad Id": RATES }, 0, ["Bad Id"]],
    ["a non-object table is ignored", [1], 0, ["costs.prices"]],
  ];
  for (const [name, own, overridden, ignored] of cases) {
    test(name, () => {
      const prices = loadPrices({ costs: { prices: own } });
      assert.equal(prices.overridden, overridden);
      assert.deepEqual(prices.ignored, ignored);
    });
  }

  test("an override wins over the table", () => {
    const prices = loadPrices({
      costs: { prices: { "claude-opus-5-5": RATES } },
    });
    assert.equal(costOf(priceFor(prices, "claude-opus-5-5"), usage), 1);
  });
});

describe("priceFor", () => {
  const prices = loadPrices(null);
  const cases = [
    ["claude-opus-5-5", 4],
    ["claude-opus-5-5-20260101", 4],
    ["claude-opus-4-20250514", 15],
    ["claude-opus-4-5-20251101", 5],
  ];
  for (const [model, input] of cases) {
    test(`${model} resolves to the right family`, () => {
      assert.equal(priceFor(prices, model).input, input);
    });
  }

  const unknown = [
    "claude-opus-4-9",
    "claude-opus-5-5x",
    "claude-opus-5-5-2026",
    "gpt-4",
    "other",
  ];
  for (const model of unknown) {
    test(`${model} is not in the table`, () => {
      assert.equal(priceFor(prices, model), null);
    });
  }

  test("an unknown price yields no cost", () => {
    assert.equal(costOf(null, usage), null);
  });
});
