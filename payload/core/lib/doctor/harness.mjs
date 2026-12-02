import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { antigravityHooks } from "../compiler/hooks/antigravity.mjs";
import { claudeHooks } from "../compiler/hooks/claude.mjs";
import { claudeSettingsRel, mcpRel } from "../compiler/settings/claude.mjs";
import {
  enabledNames,
  isShippedConnector,
  readConnectors,
} from "../compiler/settings/connectors.mjs";
import { parseJsonObject } from "../json-object.mjs";
import { checkClaudeVersion, detectClaudeVersion } from "./claude-version.mjs";

const ANTIGRAVITY_HOOKS_REL = ".agents/hooks.json";

function readJsonObject(path) {
  if (!existsSync(path)) return null;
  const parsed = parseJsonObject(readFileSync(path, "utf8"));
  return parsed.ok ? parsed.value : undefined;
}

function entriesOf(list) {
  return list.flatMap((group) =>
    (group.hooks ?? [group]).map(
      (hook) =>
        `${group.matcher ?? ""}\u0000${hook.command}\u0000${(hook.args ?? []).join("\u0000")}`,
    ),
  );
}

function missingEvents(expected, actualFor) {
  return Object.entries(expected)
    .filter(([event, list]) => {
      const present = entriesOf(actualFor(event) ?? []);
      return !entriesOf(list).every((command) => present.includes(command));
    })
    .map(([event]) => event);
}

function reportHooks(add, id, file, missing) {
  if (missing === undefined) {
    add(id, "warn", `${file} is not plain JSON; cannot verify`);
  } else if (missing.length === 0) {
    add(id, "ok", `kit hook entries present in ${file}`);
  } else {
    add(
      id,
      "fail",
      `${file} lacks kit hooks: ${missing.join(", ")}; run mca init`,
    );
  }
}

function checkClaudeHooks(add, settings) {
  const missing =
    settings === undefined
      ? undefined
      : missingEvents(claudeHooks(), (event) => settings?.hooks?.[event]);
  reportHooks(add, "hooks-claude", claudeSettingsRel, missing);
}

function checkAutoMemory(add, settings, kit) {
  if (settings === undefined) {
    add(
      "auto-memory",
      "warn",
      `${claudeSettingsRel} is not plain JSON; cannot verify`,
    );
  } else if (kit.memory?.claudeAutoMemory === "off") {
    if (settings?.autoMemoryEnabled === false) {
      add("auto-memory", "ok", "Claude auto-memory is off");
    } else {
      add(
        "auto-memory",
        "warn",
        "autoMemoryEnabled is not false; run mca init",
      );
    }
  }
}

function checkConnectors(add, { ws, kit }, settings) {
  const connectors = readConnectors(kit);
  const enabled = enabledNames(connectors);
  const mcp = readJsonObject(join(ws, mcpRel));
  const listed = Array.isArray(settings?.enabledMcpjsonServers)
    ? settings.enabledMcpjsonServers
    : [];
  const shipped = new Set(
    connectors.filter(isShippedConnector).map((item) => item.name),
  );
  const unwired = enabled.filter(
    (name) =>
      !mcp?.mcpServers?.[name] || (shipped.has(name) && !listed.includes(name)),
  );
  const leaked = connectors
    .filter((item) => !item.enabled && listed.includes(item.name))
    .map((item) => item.name);
  if (unwired.length > 0) {
    add(
      "connectors",
      "warn",
      `enabled but not wired: ${unwired.join(", ")}; run mca connectors on`,
    );
  } else if (leaked.length > 0) {
    add(
      "connectors",
      "warn",
      `disabled but listed in enabledMcpjsonServers: ${leaked.join(", ")}; run mca connectors off`,
    );
  } else {
    add(
      "connectors",
      "ok",
      enabled.length === 0 ? "none enabled" : `enabled: ${enabled.join(", ")}`,
    );
  }
}

function checkUserConnectors(add, homedir) {
  const user = readJsonObject(join(homedir, ".claude.json"));
  const outside = Object.keys(user?.mcpServers ?? {});
  if (outside.length > 0) {
    add(
      "connectors-outside",
      "warn",
      `user-level connectors (reported only): ${outside.join(", ")}`,
    );
  }
}

export function checkClaude(add, ctx) {
  if (ctx.kit.harnesses?.claude?.enabled !== true) return;
  const settings = readJsonObject(join(ctx.ws, claudeSettingsRel));
  checkClaudeHooks(add, settings);
  checkClaudeVersion(add, (ctx.claudeVersion ?? detectClaudeVersion)());
  checkAutoMemory(add, settings, ctx.kit);
  checkConnectors(add, ctx, settings);
  checkUserConnectors(add, ctx.homedir);
}

export function checkAntigravity(add, { ws, kit }) {
  if (kit.harnesses?.antigravity?.enabled !== true) return;
  const doc = readJsonObject(join(ws, ANTIGRAVITY_HOOKS_REL));
  const missing =
    doc === undefined
      ? undefined
      : Object.entries(antigravityHooks()).flatMap(([name, events]) =>
          missingEvents(events, (event) => doc?.[name]?.[event]).map(
            (event) => `${name}.${event}`,
          ),
        );
  reportHooks(add, "hooks-antigravity", ANTIGRAVITY_HOOKS_REL, missing);
}
