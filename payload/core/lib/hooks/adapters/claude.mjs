import { blankEvent, firstText, json, parseObject, text } from "./shared.mjs";

export const id = "claude";

export const events = {
  PreToolUse: "pre-tool",
  PostToolUse: "post-tool",
  UserPromptSubmit: "prompt",
  Stop: "stop",
  SessionStart: "session-start",
};

const tools = {
  Bash: "shell",
  Write: "write",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
  Read: "read",
  Grep: "search",
  Glob: "search",
  WebFetch: "web",
  WebSearch: "web",
  Agent: "agents",
  Task: "agents",
  AskUserQuestion: "ask",
};

export function toolsFor(kinds) {
  return Object.keys(tools).filter((name) => kinds.includes(tools[name]));
}

function editedContent(input) {
  const parts = [text(input.content), text(input.new_string)];
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits) parts.push(text(edit?.new_string));
  }
  return parts.filter((part) => part !== "").join("\n");
}

function questionText(input) {
  const first = Array.isArray(input.questions) ? input.questions[0] : null;
  return firstText(first, ["header", "question"]);
}

export function normalize(stdin, env = process.env) {
  const payload = parseObject(stdin);
  if (!payload) return null;
  const input = payload.tool_input ?? {};
  const name = text(payload.tool_name);
  const event = blankEvent(id);
  const file = firstText(input, ["file_path", "notebook_path", "path"]);
  event.harnessEvent = text(payload.hook_event_name);
  event.event = events[event.harnessEvent] ?? "";
  event.tool = tools[name] ?? name;
  event.paths = file === "" ? [] : [file];
  event.command = text(input.command);
  event.content =
    event.tool === "ask" ? questionText(input) : editedContent(input);
  event.prompt = text(payload.prompt);
  event.sessionId = text(payload.session_id);
  event.cwd = text(payload.cwd) || text(env.CLAUDE_PROJECT_DIR);
  event.transcriptPath = text(payload.transcript_path);
  event.lastMessage = text(payload.last_assistant_message);
  event.continuation = payload.stop_hook_active === true;
  event.subagent = Boolean(payload.agent_id);
  event.turnStart = event.event === "prompt";
  return event;
}

export function passOutput() {
  return "";
}

function claudeName(event) {
  if (event.harnessEvent) return event.harnessEvent;
  return Object.keys(events).find((name) => events[name] === event.event) ?? "";
}

export function emit(result, event) {
  const message = result?.message ?? "";
  if (!result || result.action === "pass" || message === "") return "";
  const name = claudeName(event);
  if (event.event === "pre-tool" && result.action !== "warn") {
    return json({
      hookSpecificOutput: {
        hookEventName: name,
        permissionDecision: result.action === "block" ? "deny" : "ask",
        permissionDecisionReason: message,
      },
    });
  }
  if (event.event === "prompt" && result.action === "block") {
    return json({ decision: "block", reason: message });
  }
  if (event.event === "stop") return json({ systemMessage: message });
  return json({
    hookSpecificOutput: { hookEventName: name, additionalContext: message },
  });
}
