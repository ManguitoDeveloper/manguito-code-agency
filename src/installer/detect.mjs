import {
  accessSync,
  constants,
  existsSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";

const SKIPPED_CHILDREN = new Set(["node_modules"]);

const HARNESSES = {
  claude: { folders: [".claude"], files: ["CLAUDE.md"], binary: "claude" },
  antigravity: {
    folders: [".agents"],
    files: ["AGENTS.md", "GEMINI.md"],
    binary: "agy",
  },
};

const UNSUPPORTED_MARKERS = [
  ".codex",
  ".cursor",
  ".gemini",
  ".opencode",
  ".windsurf",
];

export const SUPPORTED_HARNESSES = Object.keys(HARNESSES);

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function findGitRoot(dir) {
  let current = dir;
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function findChildRepos(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !SKIPPED_CHILDREN.has(entry.name))
    .filter((entry) => existsSync(join(dir, entry.name, ".git")))
    .map((entry) => entry.name)
    .sort();
}

export function nearestNonRepoParent(dir) {
  let current = dir;
  for (;;) {
    const root = findGitRoot(current);
    if (root === null) return current;
    const parent = dirname(root);
    if (parent === root) return null;
    current = parent;
  }
}

export function findOnPath(
  name,
  {
    pathEnv = process.env.PATH ?? "",
    platform = process.platform,
    pathExt = process.env.PATHEXT,
  } = {},
) {
  const extensions =
    platform === "win32"
      ? ["", ...(pathExt ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)]
      : [""];
  for (const folder of pathEnv.split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = join(folder, `${name}${extension}`);
      if (!isFile(candidate)) continue;
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function detectHarnesses(workspace, pathOptions = {}) {
  const result = {};
  for (const [name, spec] of Object.entries(HARNESSES)) {
    const signals = [
      ...spec.folders
        .filter((folder) => isDirectory(join(workspace, folder)))
        .map((folder) => `${folder}/`),
      ...spec.files.filter((file) => isFile(join(workspace, file))),
    ];
    if (findOnPath(spec.binary, pathOptions))
      signals.push(`${spec.binary} on PATH`);
    result[name] = { detected: signals.length > 0, signals };
  }
  const unsupported = UNSUPPORTED_MARKERS.filter((marker) =>
    existsSync(join(workspace, marker)),
  );
  return { harnesses: result, unsupported };
}

export function parseHarnessOverride(value) {
  const names = String(value)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) {
    throw new Error(
      "--harness needs at least one of: " + SUPPORTED_HARNESSES.join(", "),
    );
  }
  const unknown = names.filter((name) => !SUPPORTED_HARNESSES.includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown harness: ${unknown.join(", ")}. Supported in v1: ${SUPPORTED_HARNESSES.join(", ")}`,
    );
  }
  return [...new Set(names)];
}

export function detectWorkspace(dir, pathOptions = {}) {
  const real = realpathSync(dir);
  if (!isDirectory(real)) throw new Error(`Not a directory: ${dir}`);
  const gitRoot = findGitRoot(real);
  const { harnesses, unsupported } = detectHarnesses(real, pathOptions);
  if (gitRoot !== null) {
    const parent = nearestNonRepoParent(real);
    return {
      dir: real,
      status: "in-repo",
      gitRoot,
      repos: [],
      offerParent: parent,
      harnesses,
      unsupported,
      warnings: [
        `${real} is inside the git work tree ${gitRoot}; the kit never installs into a repo.` +
          (parent === null ? "" : ` Install in ${parent} instead.`),
      ],
    };
  }
  const repos = findChildRepos(real);
  const few = repos.length < 2;
  return {
    dir: real,
    status: few ? "few-repos" : "ok",
    gitRoot: null,
    repos,
    offerParent: null,
    harnesses,
    unsupported,
    warnings: few
      ? [
          `This does not look like a workspace: ${repos.length} child git repo(s) found, at least 2 expected.`,
        ]
      : [],
  };
}

export function evaluateWorkspace(
  detection,
  { yes = false, allowFewRepos = false, confirmed = false } = {},
) {
  if (detection.status === "in-repo") {
    return {
      proceed: false,
      reason: "in-repo",
      offerParent: detection.offerParent,
    };
  }
  if (detection.status === "ok") return { proceed: true, reason: "ok" };
  if (yes && allowFewRepos) return { proceed: true, reason: "allow-few-repos" };
  if (confirmed) return { proceed: true, reason: "confirmed" };
  return { proceed: false, reason: "needs-confirm" };
}
