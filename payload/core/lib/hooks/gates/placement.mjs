import { existsSync } from "node:fs";
import { matchesAny } from "../glob.mjs";
import { relativePosix } from "../paths.mjs";

export const placement = {
  key: "placement",
  events: ["pre-tool"],
  run(event, ctx) {
    if (event.tool !== "write") return null;
    const kinds = Array.isArray(ctx.config.kinds) ? ctx.config.kinds : [];
    if (kinds.length === 0) return null;
    for (const path of event.paths) {
      const rel = relativePosix(ctx.workspace, path);
      if (rel === null || existsSync(path)) continue;
      for (const kind of kinds) {
        if (!matchesAny([kind.match], rel)) continue;
        if (matchesAny(kind.allowedIn, rel)) continue;
        const allowed = (kind.allowedIn ?? []).join(", ");
        return {
          action: "warn",
          message: `Placement: new file ${rel} matches ${kind.match} but sits outside ${allowed || "any allowed folder"}. Move it to where this repository keeps that kind of file.`,
        };
      }
    }
    return null;
  },
};
