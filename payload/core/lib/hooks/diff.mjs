import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { commentOptions, counts, inScope } from "./gates/comments.mjs";
import { scanText, styleOf } from "./comments-scan.mjs";
import { findWorkspace, loadKitSafe } from "./config.mjs";

const MAX_BUFFER = 256 * 1024 * 1024;
const BASE_CANDIDATES = [
  "origin/HEAD",
  "origin/main",
  "origin/master",
  "main",
  "master",
];

function git(repo, args) {
  return execFileSync(
    "git",
    ["-C", repo, "-c", "core.quotepath=false", ...args],
    {
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    },
  );
}

function defaultBase(repo) {
  for (const candidate of BASE_CANDIDATES) {
    try {
      return git(repo, ["merge-base", "HEAD", candidate]).trim();
    } catch {
      continue;
    }
  }
  return "HEAD";
}

const ESCAPES = { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\" };

function unquote(quoted) {
  const bytes = [];
  const body = quoted.slice(1, -1);
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    const octal = /^[0-7]{3}/.exec(body.slice(i + 1, i + 4));
    if (char !== "\\") {
      bytes.push(...Buffer.from(char));
    } else if (octal) {
      bytes.push(Number.parseInt(octal[0], 8));
      i += 3;
    } else {
      bytes.push(...Buffer.from(ESCAPES[body[i + 1]] ?? body[i + 1]));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function targetFile(raw) {
  const rest = raw.slice(4);
  const path = rest.startsWith('"')
    ? unquote(rest.trimEnd())
    : rest.replace(/\t$/, "");
  return path.startsWith("b/") ? path.slice(2) : null;
}

export function addedLines(diffText) {
  const byFile = new Map();
  let file = null;
  let line = 0;
  let inHunk = false;
  for (const raw of diffText.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      file = null;
      inHunk = false;
    } else if (raw.startsWith("@@")) {
      const match = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      line = match ? Number(match[1]) : 0;
      inHunk = true;
    } else if (!inHunk && raw.startsWith("+++ ")) {
      file = targetFile(raw);
      if (file && !byFile.has(file)) byFile.set(file, new Set());
    } else if (inHunk && file && raw.startsWith("+")) {
      byFile.get(file).add(line);
      line += 1;
    } else if (inHunk && raw.startsWith(" ")) {
      line += 1;
    }
  }
  return byFile;
}

export function diffComments({ repo, base, cwd = process.cwd() }) {
  const repoDir = resolve(cwd, repo ?? ".");
  if (!existsSync(repoDir)) {
    return { code: 2, out: `gate comments: no such folder: ${repoDir}\n` };
  }
  let top;
  try {
    top = git(repoDir, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return {
      code: 2,
      out: `gate comments: ${repoDir} is not a git repository; run \`agency.mjs gate comments --diff <repo>\`\n`,
    };
  }
  const workspace = findWorkspace([top, cwd]);
  const kit = workspace ? loadKitSafe(workspace) : null;
  const options = commentOptions(kit?.gates?.comments);
  const baseRef = base ?? defaultBase(top);
  let changed;
  try {
    changed = addedLines(
      git(top, ["diff", "-U0", "--no-color", "--no-ext-diff", baseRef]),
    );
  } catch (error) {
    const reason = String(error.stderr ?? error.message)
      .trim()
      .split("\n")[0];
    return { code: 2, out: `gate comments: ${reason}\n` };
  }
  for (const file of git(top, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ])
    .split("\0")
    .filter(Boolean)) {
    changed.set(file, null);
  }
  const findings = [];
  let checked = 0;
  for (const [file, lines] of changed) {
    const abs = join(top, file);
    if (!inScope(file, options, { checkInclude: false }) || !existsSync(abs))
      continue;
    checked += 1;
    for (const item of scanText(
      readFileSync(abs, "utf8"),
      { style: styleOf(file), jsdoc: options.jsdoc },
      lines,
    )) {
      findings.push({ ...item, file });
    }
  }
  const label = baseRef.length === 40 ? baseRef.slice(0, 10) : baseRef;
  if (findings.length === 0) {
    return {
      code: 0,
      out: `gate comments: clean, ${checked} changed file(s) checked vs ${label}\n`,
    };
  }
  const total = counts(findings);
  const shown = findings
    .slice(0, 10)
    .map(
      (item) =>
        `  ${item.file}:${item.line}  [${item.kind}] ${item.text.slice(0, 100)}`,
    );
  if (findings.length > 10) shown.push(`  and ${findings.length - 10} more`);
  return {
    code: 1,
    out: `gate comments: ${total.comments} comment(s), ${total.casts} cast(s) vs ${label}. Delete each comment, give each cast a real type, or name a survivor in your report with why it earns its place.\n${shown.join("\n")}\n`,
  };
}
