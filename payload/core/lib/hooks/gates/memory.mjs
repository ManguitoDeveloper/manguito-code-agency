import { currentEngineVersion } from "../config.mjs";
import { readVerifiedLock } from "../../lock-verify.mjs";
import { memoryPaths } from "../../memory/paths.mjs";
import { rebuildIfStale } from "../../memory/store.mjs";
import { readRegularFile } from "../regular-file.mjs";
import { lastHumanEntry, readEntries } from "../transcript.mjs";

const IMPORTS_MEMORY = new Set(["claude"]);
const MAX_MEMORY_CHARS = 8000;
const MAX_MEMORY_BYTES = 1024 * 1024;
const CORRECTION =
  /^\s*(?:no\b|nope\b|don'?t\b|do not\b|stop\b|wrong\b|that'?s (?:not|wrong)|not what i\b|i (?:said|told you|asked)\b|actually\b|never\b|why did you\b)/i;

function readText(path) {
  return readRegularFile(path, MAX_MEMORY_BYTES) ?? "";
}

function refreshIndex(ctx) {
  try {
    rebuildIfStale(ctx.workspace);
  } catch {
    return;
  }
}

function memoryIndexPath(workspace) {
  try {
    return memoryPaths(workspace).index;
  } catch {
    return "";
  }
}

function memoryIndex(ctx) {
  if (ctx.kit.rules?.memory?.enabled === false) return "";
  const text = readText(memoryIndexPath(ctx.workspace)).trim();
  if (text === "") return "";
  const body =
    text.length > MAX_MEMORY_CHARS
      ? `${text.slice(0, MAX_MEMORY_CHARS)}\n...`
      : text;
  return `Workspace memory index:\n${body}`;
}

function lockedVersion(ctx) {
  const verified = readVerifiedLock(ctx.workspace, ctx.engineDirs);
  return verified.state === "verified"
    ? (verified.lock.engineVersion ?? "")
    : "";
}

function versionDrift(ctx) {
  const workspaceVersion = lockedVersion(ctx);
  const current = ctx.engineDirs
    .map((home) => currentEngineVersion(home))
    .find((id) => id !== null);
  if (!workspaceVersion || !current || workspaceVersion === current) return "";
  return `Engine ${current} is installed but this workspace was synced with ${workspaceVersion}: run \`mca upgrade\`.`;
}

function sessionStart(event, ctx) {
  const lines = [];
  if (ctx.kit.rules?.memory?.enabled !== false) refreshIndex(ctx);
  if (!IMPORTS_MEMORY.has(event.harness)) lines.push(memoryIndex(ctx));
  lines.push(versionDrift(ctx));
  const message = lines.filter(Boolean).join("\n\n");
  return message === "" ? null : { action: "warn", message };
}

function stop(event, ctx) {
  if (event.continuation || event.subagent) return null;
  if (ctx.kit.rules?.memory?.enabled === false) return null;
  const turn = lastHumanEntry(readEntries(event.transcriptPath));
  if (!turn || !CORRECTION.test(turn.text)) return null;
  return {
    action: event.harness === "claude" ? "block" : "warn",
    message:
      "The user corrected you this turn: if it should stick, record it with the agency-memory skill.",
  };
}

export const memory = {
  key: "memory",
  events: ["session-start", "stop"],
  run(event, ctx) {
    if (event.event === "session-start") return sessionStart(event, ctx);
    return stop(event, ctx);
  },
};
