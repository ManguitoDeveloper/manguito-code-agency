import { statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { ENGINE_KIT } from "../../workspace-trust.mjs";
import { FAKED_TERMINAL_ASK, fakesOwnerTerminal } from "../faked-terminal.mjs";
import { matchesAny } from "../glob.mjs";
import { createShellChecker } from "../guard-shell.mjs";
import { readRegularFile } from "../regular-file.mjs";
import {
  NeedsConfirm,
  canonicalPath,
  createRealResolver,
  foldCase,
  isInside,
  oversizedPaths,
  relativePosix,
} from "../paths.mjs";
import { findSecret } from "../secrets.mjs";
import { GATED_SKILLS, consentRel } from "../../state/program-consent.mjs";

function gatedFolder(skill) {
  return `.agents/skills/${skill}`;
}

export const BUILT_IN_READ_ONLY = [
  ".agents/core/**",
  ".agents/skills/mca-*/**",
  ".agents/skills/agency-*/**",
  ".agents/kit.json",
  ".agents/kit.lock.json",
  ".agents/hooks.json",
  ...GATED_SKILLS.map(consentRel),
  ...GATED_SKILLS.map(gatedFolder),
  ...GATED_SKILLS.map((skill) => `${gatedFolder(skill)}/**`),
  ".agents/.backup/**",
  ".agents/.removed/**",
  ".mcp.json",
  ".claude/settings.json",
  ".claude/settings.local.json",
];

const KIT_MANAGED = new Set([
  ".mcp.json",
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".agents/kit.json",
  ".agents/hooks.json",
  ...GATED_SKILLS.map(consentRel),
]);
const KIT_FOLDERS = new Set([
  ".agents",
  ".agents/core",
  ".agents/state",
  ".agents/skills",
  ".agents/.backup",
  ".agents/.removed",
  ".claude",
]);
const MCA_SKILL = /^\.agents\/skills\/(?:mca|agency)-[^/]*$/;
const ENGINE_FILES = new Set(["engine.json", "workspaces.json"]);
const KIT_MESSAGE =
  "The kit manages this file. Change connectors with `mca connectors on|off`, or edit it yourself outside the agent session. A skill's program answer is the owner's: ask them to run `node .agents/core/bin/mca.mjs consent <skill> allow` (or `refuse`) in their own terminal.";
const GATED_MESSAGE =
  "This skill's scripts and hook are installed only after the owner allows them: ask them to run `node .agents/core/bin/mca.mjs consent <skill> allow` (or `refuse`) in their own terminal, then `mca update`. To remove the skill, run `mca skills remove <skill>`.";
const ENGINE_MESSAGE =
  "Change the overlay or run an upgrade instead of editing the engine copy.";

function inGatedSkill(rel) {
  return GATED_SKILLS.some((skill) => {
    const folder = gatedFolder(skill);
    return rel === folder || rel.startsWith(`${folder}/`);
  });
}

function readOnlyMessage(managed, gated) {
  if (managed) return KIT_MESSAGE;
  if (gated) return GATED_MESSAGE;
  return ENGINE_MESSAGE;
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function holdsEngineMarker(dir) {
  try {
    return (
      JSON.parse(readRegularFile(join(dir, "engine.json"), 65536) ?? "").kit ===
      ENGINE_KIT
    );
  } catch {
    return false;
  }
}

function engineShaped(dir) {
  return isDirectory(join(dir, "versions")) || holdsEngineMarker(dir);
}

function kitTerritory(rels, name) {
  return rels.some((rel) => rel === name || rel === `.agents/${name}`);
}

function engineFileReason(abs, rels) {
  const name = foldCase(basename(abs));
  if (!ENGINE_FILES.has(name)) return false;
  return kitTerritory(rels, name) || engineShaped(dirname(abs));
}

function shownFolder(workspace, abs) {
  const rel = relativePosix(workspace, abs);
  if (rel === "") return "the workspace folder";
  return rel ?? abs;
}

function kitFolderChecker(ctx) {
  const realNearest = createRealResolver();
  const realWorkspace = realNearest(ctx.workspace);
  return (target, { ancestors = true } = {}) => {
    const abs = canonicalPath(target);
    const real = realNearest(abs);
    const rels = [
      relativePosix(ctx.workspace, abs),
      relativePosix(realWorkspace, real),
    ]
      .filter((rel) => rel !== null)
      .map(foldCase);
    const exact = rels.some(
      (rel) => KIT_FOLDERS.has(rel) || MCA_SKILL.test(rel),
    );
    const above =
      ancestors &&
      (isInside(ctx.workspace, abs) || isInside(realWorkspace, real));
    if (!exact && !above) return null;
    return `Guard: ${shownFolder(ctx.workspace, abs)} is a kit folder or holds one. Removing, moving or renaming it switches the guard off until the next \`mca init\`.`;
  };
}

function readOnlyChecker(ctx) {
  const extra = Array.isArray(ctx.config.readOnlyPaths)
    ? ctx.config.readOnlyPaths
    : [];
  const globs = [...new Set([...BUILT_IN_READ_ONLY, ...extra])].map((glob) =>
    typeof glob === "string" ? foldCase(glob) : glob,
  );
  const realNearest = createRealResolver();
  const realWorkspace = realNearest(ctx.workspace);
  const engines = ctx.engineDirs.map(realNearest);
  return (target) => {
    const abs = canonicalPath(target);
    const real = realNearest(abs);
    const lexical = relativePosix(ctx.workspace, abs);
    const resolved = relativePosix(realWorkspace, real);
    const listed = [lexical, resolved].some(
      (rel) => rel !== null && matchesAny(globs, foldCase(rel)),
    );
    const shown = lexical ?? resolved;
    const rels = [lexical, resolved]
      .filter((rel) => rel !== null)
      .map(foldCase);
    if (listed || engineFileReason(real, rels)) {
      const managed = rels.some((rel) => KIT_MANAGED.has(rel));
      const gated = rels.some(inGatedSkill);
      return `Guard: ${shown} is read-only. ${readOnlyMessage(managed, gated)}`;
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

function secretVerdict(event) {
  const targets = event.paths.length === 0 ? [""] : event.paths;
  for (const path of targets) {
    const secret = findSecret(event.content, path);
    if (secret) {
      return block(
        `Guard: the content written${path === "" ? "" : ` to ${path}`} contains a secret (${secret}). Use an environment variable and an example file instead.`,
      );
    }
  }
  return null;
}

function markerVerdict(event) {
  const planting = event.paths.some(
    (path) => foldCase(basename(canonicalPath(path))) === "engine.json",
  );
  if (!planting || !event.content.includes(ENGINE_KIT)) return null;
  return block(
    "Guard: an engine marker cannot be written from an agent session.",
  );
}

const PATH_BUDGET_MS = 1500;

function tooMany() {
  return {
    action: "ask",
    message:
      "Guard: this call names too many or too long paths to check safely. Confirm it by hand or split it up.",
  };
}

export const guard = {
  key: "guard",
  events: ["pre-tool"],
  run(event, ctx) {
    const readOnlyReason = readOnlyChecker(ctx);
    if (event.tool === "shell") {
      if (event.command === "") return null;
      const check = createShellChecker(
        ctx,
        readOnlyReason,
        kitFolderChecker(ctx),
      );
      const verdict = check(
        event.command,
        resolve(event.cwd || ctx.workspace),
        event.shellDialect,
      );
      if (verdict !== null || !fakesOwnerTerminal(event.command)) {
        return verdict;
      }
      return { action: "ask", message: FAKED_TERMINAL_ASK };
    }
    if (event.tool !== "write" && event.tool !== "edit") return null;
    if (oversizedPaths(event.paths)) return tooMany();
    const deadline = Date.now() + PATH_BUDGET_MS;
    for (const path of event.paths) {
      if (Date.now() > deadline) return tooMany();
      try {
        const reason = readOnlyReason(path);
        if (reason) return block(reason);
      } catch (error) {
        if (!(error instanceof NeedsConfirm)) throw error;
        return { action: "ask", message: error.message };
      }
    }
    return markerVerdict(event) ?? secretVerdict(event);
  },
};
