import { forEachLine, readRegularFile } from "../hooks/regular-file.mjs";
import { stripUnprintable } from "../printable.mjs";
import { costOf, priceFor } from "./prices.mjs";

const FIELD_MAX = 1e10;
const MODEL_ID = /^[a-z0-9.-]{1,64}$/;
const AGENT_TYPE = /^[A-Za-z0-9:_-]{1,64}$/;
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_META_BYTES = 16 * 1024;
const MAX_ID_CHARS = 128;
const DESCRIPTION_CHARS = 48;
const LEAD = "lead";
const MAIN_NEEDLES = ['"usage"', '"subagent_type"', '"agentId"'];
const USAGE_NEEDLES = ['"usage"'];

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= FIELD_MAX;
}

function optionalCount(value) {
  return value === undefined ? 0 : value;
}

function cacheSplit(usage) {
  const total = optionalCount(usage.cache_creation_input_tokens);
  const detail = usage.cache_creation;
  if (!isObject(detail)) return { total, cache5m: total, cache1h: 0 };
  const cache5m = optionalCount(detail.ephemeral_5m_input_tokens);
  const cache1h = optionalCount(detail.ephemeral_1h_input_tokens);
  const rest = Math.max(0, total - cache5m - cache1h);
  return { total, cache5m: cache5m + rest, cache1h };
}

function messageKey(entry) {
  const id = entry.message.id ?? entry.requestId;
  if (typeof id !== "string" || id === "" || id.length > MAX_ID_CHARS)
    return null;
  return id;
}

export function parseAssistant(entry) {
  if (!isObject(entry) || entry.type !== "assistant") return null;
  const message = entry.message;
  if (!isObject(message) || !isObject(message.usage)) return null;
  if (message.model === "<synthetic>") return null;
  const usage = message.usage;
  const split = isObject(usage.cache_creation) ? usage.cache_creation : {};
  const fields = [
    usage.input_tokens,
    usage.output_tokens,
    usage.cache_read_input_tokens,
    usage.cache_creation_input_tokens,
    split.ephemeral_5m_input_tokens,
    split.ephemeral_1h_input_tokens,
  ];
  const present = fields.filter((value) => value !== undefined);
  if (
    !isCount(usage.input_tokens) ||
    !isCount(usage.output_tokens) ||
    !present.every(isCount)
  ) {
    return { invalid: true };
  }
  const cache = cacheSplit(usage);
  const model =
    typeof message.model === "string" && MODEL_ID.test(message.model)
      ? message.model
      : "other";
  const stamp = Date.parse(entry.timestamp);
  return {
    key: messageKey(entry),
    ts: Number.isFinite(stamp) ? stamp : null,
    model,
    input: usage.input_tokens,
    output: usage.output_tokens,
    cacheRead: optionalCount(usage.cache_read_input_tokens),
    cache5m: cache.cache5m,
    cache1h: cache.cache1h,
    fast: usage.speed === "fast",
    sidechain: entry.isSidechain === true,
    agentId:
      typeof entry.agentId === "string" && AGENT_ID.test(entry.agentId)
        ? entry.agentId
        : null,
  };
}

function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function contentBlocks(entry) {
  const content = entry?.message?.content;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

function noteAgentCalls(entry, calls, results) {
  for (const block of contentBlocks(entry)) {
    if (
      block.type === "tool_use" &&
      typeof block.id === "string" &&
      isObject(block.input) &&
      typeof block.input.subagent_type === "string"
    ) {
      calls.set(block.id, {
        type: block.input.subagent_type,
        description: block.input.description,
      });
    }
    const agentId = entry.toolUseResult?.agentId;
    if (
      block.type === "tool_result" &&
      typeof block.tool_use_id === "string" &&
      typeof agentId === "string"
    ) {
      results.set(agentId, block.tool_use_id);
    }
  }
}

export function newBudget({ timeMs, totalBytes, now = Date.now }) {
  return { deadlineAt: now() + timeMs, bytesLeft: totalBytes };
}

function noteFile(state, result) {
  state.skippedLines += result.skippedLines;
  if (!result.ok) state.unreadable += 1;
  if (result.partial !== null) state.partial.add(result.partial);
}

export function newScanState() {
  return {
    records: new Map(),
    invalid: 0,
    skippedLines: 0,
    unreadable: 0,
    partial: new Set(),
    calls: new Map(),
    results: new Map(),
    anonymous: 0,
  };
}

function keepRecord(state, record, who) {
  const key = record.key ?? `anonymous:${(state.anonymous += 1)}`;
  state.records.set(key, { ...record, who });
}

function whoInMain(record) {
  if (!record.sidechain) return LEAD;
  return record.agentId ?? "subagent";
}

export function scanChatFiles(located, options, state = newScanState()) {
  const main = forEachLine(
    located.main,
    (line) => {
      const entry = parseLine(line);
      if (entry === null) return;
      noteAgentCalls(entry, state.calls, state.results);
      const record = parseAssistant(entry);
      if (record === null) return;
      if (record.invalid) {
        state.invalid += 1;
        return;
      }
      keepRecord(state, record, whoInMain(record));
    },
    { ...options, needles: MAIN_NEEDLES },
  );
  noteFile(state, main);
  for (const file of located.subagents) {
    const result = forEachLine(
      file.path,
      (line) => {
        const record = parseAssistant(parseLine(line));
        if (record === null) return;
        if (record.invalid) {
          state.invalid += 1;
          return;
        }
        keepRecord(state, record, file.agentId);
      },
      { ...options, needles: USAGE_NEEDLES },
    );
    noteFile(state, result);
  }
  return state;
}

export function scanOtherFiles(
  files,
  options,
  claimed,
  state = newScanState(),
) {
  const seen = new Map();
  for (const file of files) {
    const result = forEachLine(
      file.path,
      (line) => {
        const record = parseAssistant(parseLine(line));
        if (record === null || record.invalid) return;
        if (record.key !== null && claimed.has(record.key)) return;
        const key = record.key ?? `anonymous:${(state.anonymous += 1)}`;
        seen.set(key, record);
      },
      { ...options, needles: USAGE_NEEDLES },
    );
    noteFile(state, result);
  }
  state.records = seen;
  return state;
}

function readMeta(path) {
  const text = readRegularFile(path, MAX_META_BYTES);
  if (text === null) return null;
  const meta = parseLine(text);
  return isObject(meta) ? meta : null;
}

function shortText(value) {
  if (typeof value !== "string") return "";
  return stripUnprintable(value).trim().slice(0, DESCRIPTION_CHARS);
}

export function agentLabels(located, state) {
  const labels = new Map();
  for (const file of located.subagents) {
    const meta = readMeta(file.metaPath);
    const call = state.calls.get(state.results.get(file.agentId) ?? "");
    const metaType =
      typeof meta?.agentType === "string" && AGENT_TYPE.test(meta.agentType)
        ? meta.agentType
        : null;
    const callType =
      typeof call?.type === "string" && AGENT_TYPE.test(call.type)
        ? call.type
        : null;
    const description =
      shortText(meta?.description) || shortText(call?.description);
    labels.set(file.agentId, {
      type: metaType ?? callType ?? "subagent",
      description,
      running: meta !== null && meta.finished !== true,
    });
  }
  return labels;
}

function whoLabel(who, labels) {
  if (who === LEAD) return LEAD;
  const known = labels.get(who);
  const id8 = who.slice(0, 8);
  const parts = [known?.type ?? "subagent", id8, known?.description ?? ""];
  return parts.filter((part) => part !== "").join(" ");
}

function emptyTokens() {
  return { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
}

function addTokens(into, record) {
  into.input += record.input;
  into.cacheWrite += record.cache5m + record.cache1h;
  into.cacheRead += record.cacheRead;
  into.output += record.output;
}

function tokenTotal(tokens) {
  return tokens.input + tokens.cacheWrite + tokens.cacheRead + tokens.output;
}

export function buildRows(records, labels, prices) {
  const byWho = new Map();
  for (const record of records.values()) {
    if (!byWho.has(record.who)) byWho.set(record.who, new Map());
    const models = byWho.get(record.who);
    if (!models.has(record.model)) {
      models.set(record.model, {
        tokens: emptyTokens(),
        cost: 0,
        priced: true,
      });
    }
    const line = models.get(record.model);
    addTokens(line.tokens, record);
    const cost = costOf(priceFor(prices, record.model), record);
    if (cost === null) line.priced = false;
    else line.cost += cost;
  }
  const rows = [...byWho].map(([who, models]) => {
    const lines = [...models]
      .map(([model, line]) => ({
        model,
        tokens: line.tokens,
        cost: line.priced ? line.cost : null,
        partialCost: line.cost,
      }))
      .sort(
        (a, b) =>
          b.partialCost - a.partialCost ||
          tokenTotal(b.tokens) - tokenTotal(a.tokens),
      );
    const tokens = emptyTokens();
    for (const line of lines) {
      for (const key of Object.keys(tokens)) tokens[key] += line.tokens[key];
    }
    return {
      who: whoLabel(who, labels),
      lead: who === LEAD,
      running: labels.get(who)?.running === true,
      lines: lines.map(({ model, tokens: t, cost }) => ({
        model,
        tokens: t,
        cost,
      })),
      tokens,
      cost: lines.reduce((sum, line) => sum + line.partialCost, 0),
      unpriced: lines.some((line) => line.cost === null),
    };
  });
  return rows.sort(
    (a, b) => b.cost - a.cost || tokenTotal(b.tokens) - tokenTotal(a.tokens),
  );
}

export function totalRow(rows) {
  const tokens = emptyTokens();
  let cost = 0;
  let unpriced = false;
  for (const row of rows) {
    for (const key of Object.keys(tokens)) tokens[key] += row.tokens[key];
    cost += row.cost;
    if (row.unpriced) unpriced = true;
  }
  return { tokens, cost, unpriced };
}

export function recordCosts(records, prices) {
  return [...records.values()].map((record) => ({
    ts: record.ts,
    cost: costOf(priceFor(prices, record.model), record),
  }));
}
