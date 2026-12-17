import { writeFileSync } from "node:fs";

export function human(text, ageMs = 5000) {
  return {
    type: "user",
    message: { role: "user", content: text },
    timestamp: new Date(Date.now() - ageMs).toISOString(),
  };
}

export function toolCall(id, name) {
  return {
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id, name, input: {} }],
    },
  };
}

export function toolResult(id, extra = {}) {
  return {
    type: "user",
    message: {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: id, content: "ok", ...extra },
      ],
    },
  };
}

export function writeTranscript(path, entries) {
  writeFileSync(path, `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`);
}

export function usageBlock(
  input,
  output,
  cacheRead = 0,
  write5m = 0,
  write1h = 0,
) {
  return {
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: write5m + write1h,
    cache_creation: {
      ephemeral_5m_input_tokens: write5m,
      ephemeral_1h_input_tokens: write1h,
    },
  };
}

export function assistantUsage({
  id,
  requestId,
  model = "claude-opus-5-5",
  usage,
  at = "2026-12-11T09:30:00.000Z",
  sidechain,
  agentId,
  content = [{ type: "text", text: "hello" }],
}) {
  const message = { role: "assistant", model, content, usage };
  if (id !== undefined) message.id = id;
  const entry = { type: "assistant", timestamp: at, message };
  if (requestId !== undefined) entry.requestId = requestId;
  if (sidechain !== undefined) entry.isSidechain = sidechain;
  if (agentId !== undefined) entry.agentId = agentId;
  return entry;
}

export function agentCall(id, type, description) {
  return {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id,
          name: "Agent",
          input: { subagent_type: type, description, prompt: "x" },
        },
      ],
    },
  };
}

export function agentResult(toolUseId, agentId) {
  return {
    type: "user",
    toolUseResult: { agentId, status: "completed" },
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, content: "ok" }],
    },
  };
}
