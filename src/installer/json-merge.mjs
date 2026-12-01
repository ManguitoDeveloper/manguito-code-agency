function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function parseJsonObject(text) {
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    const value = JSON.parse(text);
    if (!isObject(value)) return { ok: false, reason: "not a JSON object" };
    return { ok: true, value };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

export function renderJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function getPath(root, dotted) {
  let node = root;
  for (const key of dotted.split(".")) {
    if (!isObject(node) || !(key in node)) return { found: false };
    node = node[key];
  }
  return { found: true, value: node };
}

export function setPath(root, dotted, value) {
  const keys = dotted.split(".");
  let node = root;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node[key])) node[key] = {};
    node = node[key];
  }
  node[keys.at(-1)] = value;
}

export function deletePath(root, dotted) {
  const keys = dotted.split(".");
  const chain = [root];
  for (const key of keys.slice(0, -1)) {
    const next = chain.at(-1)?.[key];
    if (!isObject(next)) return;
    chain.push(next);
  }
  delete chain.at(-1)[keys.at(-1)];
  for (let index = chain.length - 1; index > 0; index -= 1) {
    if (Object.keys(chain[index]).length > 0) break;
    delete chain[index - 1][keys[index - 1]];
  }
}

export function mergeOwned(current, desired, previous = {}) {
  const keys = previous.keys ?? [];
  const prior = previous.prior ?? {};
  const value = clone(current);
  const nextPrior = {};
  const owned = [];
  for (const [key, wanted] of desired) {
    const existing = getPath(value, key);
    if (keys.includes(key)) {
      if (key in prior) nextPrior[key] = prior[key];
    } else if (existing.found) {
      nextPrior[key] = clone(existing.value);
    }
    setPath(
      value,
      key,
      typeof wanted === "function"
        ? wanted(existing.found ? existing.value : undefined)
        : wanted,
    );
    owned.push(key);
  }
  for (const key of keys) {
    if (owned.includes(key)) continue;
    if (key in prior) setPath(value, key, clone(prior[key]));
    else deletePath(value, key);
  }
  return {
    value,
    keys: owned,
    prior: Object.keys(nextPrior).length > 0 ? nextPrior : null,
  };
}

export function releaseOwned(current, previous) {
  return mergeOwned(current, [], previous).value;
}

export function isEmptyObject(value) {
  return isObject(value) && Object.keys(value).length === 0;
}
