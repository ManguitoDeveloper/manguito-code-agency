import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripUnprintable } from "../printable.mjs";

export const defaultPricesPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "model-prices.json",
);

const RATE_KEYS = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite5m",
  "cacheWrite1h",
];
const MAX_RATE = 10000;
const MODEL_ID = /^[a-z0-9.-]{1,64}$/;
const DATED_SUFFIX = /^-\d{8}$/;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validRate(value) {
  return Number.isFinite(value) && value >= 0 && value <= MAX_RATE;
}

function validRates(entry) {
  return isObject(entry) && RATE_KEYS.every((key) => validRate(entry[key]));
}

function validTier(entry, keys) {
  return isObject(entry) && keys.every((key) => validRate(entry[key]));
}

function validEntry(entry) {
  if (!validRates(entry)) return false;
  if (entry.fast !== undefined && !validTier(entry.fast, ["input", "output"])) {
    return false;
  }
  if (entry.over === undefined) return true;
  return (
    validRates(entry.over) &&
    Number.isSafeInteger(entry.over.promptTokens) &&
    entry.over.promptTokens > 0
  );
}

function readTable(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!isObject(parsed) || !isObject(parsed.models)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function label(id) {
  return stripUnprintable(id).slice(0, 64);
}

export function loadPrices(kit, path = defaultPricesPath) {
  const table = readTable(path);
  const models = new Map();
  const ignored = [];
  for (const [id, entry] of Object.entries(table?.models ?? {})) {
    if (MODEL_ID.test(id) && validEntry(entry)) models.set(id, entry);
  }
  let overridden = 0;
  const own = kit?.costs?.prices;
  if (isObject(own)) {
    for (const [id, entry] of Object.entries(own)) {
      if (MODEL_ID.test(id) && validRates(entry)) {
        models.set(id, entry);
        overridden += 1;
      } else {
        ignored.push(label(id));
      }
    }
  } else if (own !== undefined) {
    ignored.push("costs.prices");
  }
  return {
    models,
    asOf:
      typeof table?.asOf === "string" ? label(table.asOf).slice(0, 10) : null,
    source: typeof table?.source === "string" ? label(table.source) : null,
    overridden,
    ignored,
  };
}

export function priceFor(prices, model) {
  if (prices.models.has(model)) return prices.models.get(model);
  for (const [id, entry] of prices.models) {
    if (model.startsWith(id) && DATED_SUFFIX.test(model.slice(id.length))) {
      return entry;
    }
  }
  return null;
}

function ratesFor(price, usage) {
  const prompt = usage.input + usage.cacheRead + usage.cache5m + usage.cache1h;
  if (price.over !== undefined && prompt > price.over.promptTokens) {
    return price.over;
  }
  if (usage.fast && price.fast !== undefined) {
    const scale = price.fast.input / price.input;
    return {
      input: price.fast.input,
      output: price.fast.output,
      cacheRead: price.cacheRead * scale,
      cacheWrite5m: price.cacheWrite5m * scale,
      cacheWrite1h: price.cacheWrite1h * scale,
    };
  }
  return price;
}

export function costOf(price, usage) {
  if (price === null) return null;
  const rate = ratesFor(price, usage);
  const micro =
    usage.input * rate.input +
    usage.output * rate.output +
    usage.cacheRead * rate.cacheRead +
    usage.cache5m * rate.cacheWrite5m +
    usage.cache1h * rate.cacheWrite1h;
  return micro / 1e6;
}
