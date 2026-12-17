import { basename } from "node:path";
import { recordAsk } from "../../state/asked.mjs";
import { isSystemText } from "../transcript.mjs";

function repoNames(ctx) {
  if (typeof ctx.repoDirs !== "function") return [];
  return ctx.repoDirs().map((dir) => basename(dir));
}

export const ownerAsk = {
  key: "ownerAsk",
  events: ["prompt"],
  run(event, ctx) {
    if (!event.turnStart || event.subagent) return null;
    if (event.prompt === "" || isSystemText(event.prompt)) return null;
    recordAsk({
      env: ctx.env,
      sessionId: event.sessionId,
      workspace: ctx.workspace,
      message: event.prompt,
      extraPhrases: ctx.kit?.rules?.git?.askPhrases ?? null,
      repoNames: repoNames(ctx),
    });
    return null;
  },
};
