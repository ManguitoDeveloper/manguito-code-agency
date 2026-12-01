import { createHash } from "node:crypto";
import { readState, writeState } from "../queue.mjs";
import { isSystemText, statTranscript } from "../transcript.mjs";

const MINUTE_MS = 60_000;

function formatIdle(minutes) {
  if (minutes < 120) return `${minutes} minutes`;
  return `${Math.round(minutes / 60)} hours`;
}

function formatTokens(tokens) {
  return `${Math.round(tokens / 1000)}k`;
}

export const staleChat = {
  key: "staleChat",
  events: ["prompt"],
  run(event, ctx) {
    if (!event.turnStart || event.subagent || isSystemText(event.prompt)) {
      return null;
    }
    const stat = statTranscript(event.transcriptPath);
    if (!stat) return null;
    const idleMinutes = Number(ctx.config.idleMinutes ?? 60);
    const minTokens = Number(ctx.config.minTokens ?? 150000);
    const now = Date.now();
    const idleMs = now - stat.mtimeMs;
    const tokens = Math.round(stat.size / 4);
    if (idleMs <= idleMinutes * MINUTE_MS || tokens <= minTokens) return null;
    const prompt = createHash("sha1").update(event.prompt).digest("hex");
    const held = readState(event.sessionId, "stale-chat", ctx.env);
    const sameGap = held?.gap === stat.mtimeMs;
    const resent =
      held?.prompt === prompt &&
      now - Number(held.heldAt) < idleMinutes * MINUTE_MS;
    if (sameGap || resent) return null;
    writeState(
      event.sessionId,
      "stale-chat",
      { gap: stat.mtimeMs, prompt, heldAt: now },
      ctx.env,
    );
    return {
      action: "block",
      message: `This chat has been idle for ${formatIdle(Math.round(idleMs / MINUTE_MS))} and holds about ${formatTokens(tokens)} tokens, which are re-sent uncached now. Send the same prompt again to continue anyway, run /compact first, or start a new chat.`,
    };
  },
};
