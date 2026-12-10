import { readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { matchesAny } from "../glob.mjs";
import { relativePosix } from "../paths.mjs";
import { readRegularFile } from "../regular-file.mjs";

const DAY_MS = 86_400_000;
const GENERIC_NAME =
  /^(index|types|styles|utils|constants|schema|schemas)\.[a-z]+$/;
const MAX_PLAN_BYTES = 1024 * 1024;
const SKIPPED_PLANS = new Set(["TEMPLATE.md", "README.md"]);

function planFiles(dir) {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md") && !SKIPPED_PLANS.has(name))
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

function plansCover(plans, rel, windowDays) {
  const cutoff = Date.now() - windowDays * DAY_MS;
  const repoRel = rel.split("/").slice(1).join("/");
  const name = basename(rel);
  const nameCounts = !GENERIC_NAME.test(name);
  return plans.some((file) => {
    try {
      if (statSync(file).mtimeMs >= cutoff) return true;
      const text = readRegularFile(file, MAX_PLAN_BYTES);
      if (text === null) return false;
      return text.includes(repoRel) || (nameCounts && text.includes(name));
    } catch {
      return false;
    }
  });
}

export const plan = {
  key: "plan",
  events: ["pre-tool"],
  run(event, ctx) {
    if (event.tool !== "write" && event.tool !== "edit") return null;
    const { sourceGlobs = [], plansDir = ".agents/state/plans" } = ctx.config;
    const windowDays = Number(ctx.config.windowDays ?? 10);
    for (const path of event.paths) {
      const rel = relativePosix(ctx.workspace, path);
      if (rel === null || !matchesAny(sourceGlobs, rel)) continue;
      const plans = planFiles(join(ctx.workspace, plansDir));
      if (plansCover(plans, rel, windowDays)) continue;
      return {
        action: "warn",
        message: `Plan-first reminder: editing source (${rel}) but no plan in ${plansDir} names this file and none was updated in the last ${windowDays} days. Non-trivial work is planned and approved first; set AGENCY_SKIP_PLAN=1 for a trivial one-liner.`,
      };
    }
    return null;
  },
};
