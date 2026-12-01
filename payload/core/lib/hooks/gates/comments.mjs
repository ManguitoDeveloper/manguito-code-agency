import { matchesAny } from "../glob.mjs";
import { relativePosix } from "../paths.mjs";
import { scanText, styleOf } from "../comments-scan.mjs";

const DEFAULT_INCLUDE = ["*/**"];
const DEFAULT_EXCLUDE = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.cache/**",
  "**/__pycache__/**",
  "**/.*/**",
];
const SAMPLE = 8;

export function commentOptions(config) {
  return {
    include: Array.isArray(config?.include) ? config.include : DEFAULT_INCLUDE,
    exclude: Array.isArray(config?.exclude) ? config.exclude : DEFAULT_EXCLUDE,
    jsdoc: config?.jsdoc === "tags" ? "tags" : "none",
  };
}

export function inScope(rel, options, { checkInclude = true } = {}) {
  if (styleOf(rel) === null) return false;
  if (matchesAny(options.exclude, rel)) return false;
  return !checkInclude || matchesAny(options.include, rel);
}

export function counts(findings) {
  const casts = findings.filter((item) => item.kind === "cast").length;
  return { casts, comments: findings.length - casts };
}

export function sampleLines(findings, limit = SAMPLE) {
  const lines = findings
    .slice(0, limit)
    .map((item) => `  ${item.line}: [${item.kind}] ${item.text.slice(0, 100)}`);
  if (findings.length > limit) {
    lines.push(`  and ${findings.length - limit} more`);
  }
  return lines.join("\n");
}

export const comments = {
  key: "comments",
  events: ["post-tool"],
  run(event, ctx) {
    if (event.tool !== "write" && event.tool !== "edit") return null;
    if (event.content === "") return null;
    const options = commentOptions(ctx.config);
    const rel = event.paths
      .map((path) => relativePosix(ctx.workspace, path))
      .find((candidate) => candidate !== null);
    if (!rel || !inScope(rel, options)) return null;
    const findings = scanText(event.content, {
      style: styleOf(rel),
      jsdoc: options.jsdoc,
    });
    if (findings.length === 0) return null;
    const total = counts(findings);
    return {
      action: "warn",
      message: `Comment gate: this edit to ${rel} added ${total.comments} comment line(s) and ${total.casts} cast(s). The default is zero comments and no cheap casts in new or modified code: delete them, or give a cast a real type. Keep only a non-obvious gotcha, a workaround with its reason, or a TODO(...).\n${sampleLines(findings)}`,
    };
  },
};
