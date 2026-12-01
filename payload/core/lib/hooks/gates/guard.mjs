import { resolve } from "node:path";
import { matchesAny } from "../glob.mjs";
import { createShellChecker } from "../guard-shell.mjs";
import { isInside, realNearest, relativePosix } from "../paths.mjs";
import { findSecret } from "../secrets.mjs";

function readOnlyChecker(ctx) {
  const globs = ctx.config.readOnlyPaths ?? [];
  const realWorkspace = realNearest(ctx.workspace);
  const engines = ctx.engineDirs.map(realNearest);
  return (abs) => {
    const real = realNearest(abs);
    const lexical = relativePosix(ctx.workspace, abs);
    const resolved = relativePosix(realWorkspace, real);
    const listed = [lexical, resolved].some(
      (rel) => rel !== null && matchesAny(globs, rel),
    );
    if (listed) {
      return `Guard: ${lexical ?? resolved} is read-only. Change the overlay or run an upgrade instead of editing the engine copy.`;
    }
    if (engines.some((dir) => isInside(real, dir))) {
      return "Guard: the shared engine directory is read-only. Change the overlay or run an upgrade instead.";
    }
    return null;
  };
}

function block(message) {
  return { action: "block", message };
}

export const guard = {
  key: "guard",
  events: ["pre-tool"],
  run(event, ctx) {
    const readOnlyReason = readOnlyChecker(ctx);
    if (event.tool === "shell") {
      if (event.command === "") return null;
      const check = createShellChecker(ctx, readOnlyReason);
      return check(event.command, resolve(event.cwd || ctx.workspace));
    }
    if (event.tool !== "write" && event.tool !== "edit") return null;
    for (const path of event.paths) {
      const reason = readOnlyReason(path);
      if (reason) return block(reason);
      const secret = findSecret(event.content, path);
      if (secret) {
        return block(
          `Guard: the content written to ${path} contains a secret (${secret}). Use an environment variable and an example file instead.`,
        );
      }
    }
    return null;
  },
};
