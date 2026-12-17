import { checkAntigravity, checkClaude } from "./harness.mjs";
import { checkGenerated, checkLinks, checkMarkdown } from "./files.mjs";
import { checkMemory } from "./memory.mjs";
import { checkRenamed } from "./renamed.mjs";

export function checkWorkspaceVersion(add, { lockVersion, currentVersion }) {
  if (currentVersion === null) return;
  if (lockVersion === currentVersion) {
    add("workspace-version", "ok", `workspace is on ${currentVersion}`);
  } else {
    add(
      "workspace-version",
      "warn",
      `workspace is on ${lockVersion ?? "none"}, engine current is ${currentVersion}; run mca upgrade`,
    );
  }
}

export function runWorkspaceChecks(ctx) {
  const checks = [];
  const add = (id, status, message) => checks.push({ id, status, message });
  checkWorkspaceVersion(add, {
    lockVersion: ctx.lock.engineVersion,
    currentVersion: ctx.currentVersion ?? null,
  });
  checkLinks(add, ctx);
  checkGenerated(add, ctx);
  checkMarkdown(add, ctx);
  checkClaude(add, ctx);
  checkAntigravity(add, ctx);
  checkMemory(add, ctx);
  checkRenamed(add, ctx);
  return checks;
}

export function hasFailure(checks) {
  return checks.some((check) => check.status === "fail");
}

export function formatChecks(checks) {
  return [
    ...checks.map(
      (check) =>
        `${check.status.toUpperCase().padEnd(4)} ${check.id}: ${check.message}`,
    ),
    hasFailure(checks) ? "Doctor: failures found." : "Doctor: no failures.",
  ];
}
