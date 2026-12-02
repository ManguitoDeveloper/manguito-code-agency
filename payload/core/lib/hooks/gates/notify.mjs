import { basename } from "node:path";
import { spawnCommand } from "../../spawn-command.mjs";
import { tokenize } from "../shell.mjs";
import {
  firstLine,
  lastAssistantText,
  lastHumanEntry,
  readEntries,
} from "../transcript.mjs";

const MAX_TITLE = 60;
const MAX_LINE = 200;

function cut(text, max) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}...` : text;
}

function launch(command, title, line) {
  const [program, ...args] = tokenize(command);
  if (!program) return;
  try {
    const child = spawnCommand(program, [...args, title, line], {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        AGENCY_NOTIFY_TITLE: title,
        AGENCY_NOTIFY_MESSAGE: line,
      },
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    return;
  }
}

function stopPing(event, ctx) {
  if (event.continuation || event.subagent) return;
  const entries = readEntries(event.transcriptPath);
  const line = firstLine(event.lastMessage || lastAssistantText(entries));
  if (line === "") return;
  const started = lastHumanEntry(entries)?.timestampMs;
  const seconds = started ? (Date.now() - started) / 1000 : 0;
  const minSeconds = Number(ctx.config.minSeconds ?? 120);
  if (!line.startsWith("Blocked:") && seconds < minSeconds) return;
  launch(
    ctx.config.command,
    cut(basename(ctx.workspace), MAX_TITLE),
    cut(line, MAX_LINE),
  );
}

function questionPing(event, ctx) {
  const subject = firstLine(event.content);
  launch(
    ctx.config.command,
    cut(basename(ctx.workspace), MAX_TITLE),
    cut(`Question waiting: ${subject || "an answer is needed"}`, MAX_LINE),
  );
}

export const notify = {
  key: "notify",
  events: ["stop", "pre-tool"],
  run(event, ctx) {
    if (!ctx.config.command) return null;
    if (event.event === "stop") stopPing(event, ctx);
    else if (event.tool === "ask") questionPing(event, ctx);
    return null;
  },
};
