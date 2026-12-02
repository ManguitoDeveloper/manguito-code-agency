import {
  lstatSync,
  mkdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

export class InstallerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "InstallerError";
    this.code = code;
  }
}

export function isInside(child, root) {
  const rel = relative(root, child);
  if (rel === "") return true;
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function isMissing(error) {
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}

export function realpathDeep(target) {
  const start = resolve(target);
  const tail = [];
  let current = start;
  for (;;) {
    try {
      return join(realpathSync(current), ...tail.toReversed());
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    let isLink = false;
    try {
      isLink = lstatSync(current).isSymbolicLink();
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    if (isLink) {
      throw new InstallerError(
        "DANGLING_LINK",
        `Refusing to resolve through a dangling symlink: ${current}`,
      );
    }
    const parent = dirname(current);
    if (parent === current) return start;
    tail.push(basename(current));
    current = parent;
  }
}

export function assertEnginePermissions(
  dir,
  { uid = process.getuid?.() } = {},
) {
  let stat;
  try {
    stat = statSync(dir);
  } catch (error) {
    if (isMissing(error)) {
      throw new InstallerError(
        "ENGINE_MISSING",
        `Engine directory not found: ${dir}`,
      );
    }
    throw error;
  }
  if (!stat.isDirectory()) {
    throw new InstallerError(
      "ENGINE_NOT_DIRECTORY",
      `Engine path is not a directory: ${dir}`,
    );
  }
  if (uid !== undefined && stat.uid !== uid) {
    throw new InstallerError(
      "ENGINE_FOREIGN_OWNER",
      `Engine directory is not owned by the current user: ${dir}`,
    );
  }
  if (process.platform !== "win32" && (stat.mode & 0o022) !== 0) {
    throw new InstallerError(
      "ENGINE_WRITABLE",
      `Engine directory is group or world writable: ${dir}`,
    );
  }
}

export function createConfinement({ workspace, engine, childRepos }) {
  if (!Array.isArray(childRepos)) {
    throw new InstallerError(
      "CHILD_REPOS_REQUIRED",
      "childRepos must be provided as an array",
    );
  }
  const workspaceRoot = realpathSync(workspace);
  const engineRoot = realpathDeep(engine);
  if (
    isInside(engineRoot, workspaceRoot) ||
    isInside(workspaceRoot, engineRoot)
  ) {
    throw new InstallerError(
      "ROOTS_OVERLAP",
      "The workspace and the engine directory must not contain each other",
    );
  }
  const repoRoots = childRepos.map((repo) =>
    realpathDeep(resolve(workspaceRoot, repo)),
  );

  function resolveTarget(target, { leaf = "follow", engine = true } = {}) {
    if (typeof target !== "string" || target === "" || target.includes("\0")) {
      throw new InstallerError(
        "INVALID_PATH",
        "Path must be a non-empty string without NUL",
      );
    }
    if (target.split(/[\\/]/).includes("..")) {
      throw new InstallerError(
        "PATH_TRAVERSAL",
        `Path contains a '..' segment: ${target}`,
      );
    }
    const absolute = isAbsolute(target)
      ? target
      : resolve(workspaceRoot, target);
    const real =
      leaf === "self"
        ? join(realpathDeep(dirname(absolute)), basename(absolute))
        : realpathDeep(absolute);
    if (isInside(real, engineRoot)) {
      if (engine) return real;
      throw new InstallerError(
        "ENGINE_PATH",
        `Path resolves into the shared engine: ${target}`,
      );
    }
    if (!isInside(real, workspaceRoot)) {
      throw new InstallerError(
        "OUTSIDE_ROOTS",
        `Path resolves outside the workspace and the engine: ${target}`,
      );
    }
    if (repoRoots.some((repo) => isInside(real, repo))) {
      throw new InstallerError(
        "CHILD_REPO",
        `Path is inside a child repository: ${target}`,
      );
    }
    return real;
  }

  function operations(check) {
    return {
      check,
      writeFile(target, data, options) {
        const real = check(target);
        mkdirSync(dirname(real), { recursive: true });
        writeFileSync(real, data, options);
        return real;
      },
      mkdir(target) {
        const real = check(target);
        mkdirSync(real, { recursive: true });
        return real;
      },
      symlink(linkTarget, linkPath) {
        const real = check(linkPath, { leaf: "self" });
        mkdirSync(dirname(real), { recursive: true });
        symlinkSync(linkTarget, real);
        return real;
      },
      remove(target) {
        const real = check(target, { leaf: "self" });
        rmSync(real, { recursive: true, force: true });
        return real;
      },
    };
  }

  const check = (target, options) => resolveTarget(target, options);
  const workspaceCheck = (target, options) =>
    resolveTarget(target, { ...options, engine: false });

  return {
    workspaceRoot,
    engineRoot,
    repoRoots,
    ...operations(check),
    workspaceOnly: operations(workspaceCheck),
  };
}
