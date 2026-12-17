import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { moveAside } from "./backup.mjs";
import { pruneEmpty } from "./apply.mjs";
import { InstallerError } from "./confine.mjs";
import { entryDigest } from "../../payload/core/lib/digest.mjs";
import { isUnprintable } from "../../payload/core/lib/printable.mjs";
import { listTree } from "./links.mjs";
import { NAME_RE, claudeLink, skillRoot } from "./lock-guard.mjs";
import { hashInput, isSealed } from "./surface.mjs";
import { consentState } from "../../payload/core/lib/state/impeccable-consent.mjs";
import { plainSteps } from "./steps.mjs";
import {
  KIT_REL,
  byName,
  effectiveKit,
  readKitConfig,
  sha256,
} from "./manifest.mjs";

const REPO_PART_RE = /^[A-Za-z0-9_.-]+$/;
const PATH_PART_RE = /^[A-Za-z0-9_.-]+$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const LICENSE_RE = /^[A-Za-z0-9.+() -]{1,64}$/;
const WEB_DEPS = ["react-dom", "vue", "svelte", "next", "vite"];
const SKIPPED_DIRS = new Set(["node_modules", ".git"]);

const PROGRAM_STATES = new Set(["installed", "withheld"]);

function invalid(message) {
  return new InstallerError("SKILL_INVALID", message);
}

export function validateRepo(repo) {
  const parts = typeof repo === "string" ? repo.split("/") : [];
  const ok =
    parts.length === 2 &&
    parts.every(
      (part) => REPO_PART_RE.test(part) && part !== "." && part !== "..",
    );
  if (!ok) throw invalid(`Invalid repo (expected owner/repo): ${String(repo)}`);
  return repo;
}

export function validatePath(path, { allowEmpty = false } = {}) {
  if (typeof path !== "string") throw invalid("Invalid skill path");
  if (path === "") {
    if (allowEmpty) return path;
    throw invalid("Skill path must not be empty");
  }
  const parts = path.split("/");
  const ok = parts.every(
    (part) => PATH_PART_RE.test(part) && part !== "." && part !== "..",
  );
  if (!ok) throw invalid(`Invalid skill path: ${path}`);
  return path;
}

export function validateCommit(commit) {
  if (typeof commit !== "string" || !COMMIT_RE.test(commit)) {
    throw invalid(`Invalid commit (expected 40 hex): ${String(commit)}`);
  }
  return commit;
}

export function validateEntry(entry, options) {
  if (entry === null || typeof entry !== "object") {
    throw invalid("Skill entry must be an object");
  }
  if (!NAME_RE.test(entry.name ?? "")) {
    throw invalid(`Invalid skill name: ${String(entry.name)}`);
  }
  validateRepo(entry.repo);
  validatePath(entry.path, options);
  validateCommit(entry.commit);
  if (!LICENSE_RE.test(entry.license ?? "")) {
    throw invalid(`Invalid license for ${entry.name}`);
  }
  const stacks = entry.stacks ?? [];
  if (!Array.isArray(stacks) || !stacks.every((s) => NAME_RE.test(s))) {
    throw invalid(`Invalid stacks for ${entry.name}`);
  }
  return {
    name: entry.name,
    repo: entry.repo,
    path: entry.path,
    license: entry.license,
    stacks,
    default: entry.default === true,
    commit: entry.commit,
    autoInstall: entry.autoInstall === true,
    program: validateProgram(entry),
  };
}

function validProgramPath(item) {
  if (typeof item !== "string" || !item.endsWith("/")) return false;
  return item
    .slice(0, -1)
    .split("/")
    .every((part) => PATH_PART_RE.test(part) && part !== "." && part !== "..");
}

function validateProgram(entry) {
  const program = entry.program ?? [];
  const ok =
    Array.isArray(program) &&
    program.length <= 8 &&
    program.every(validProgramPath);
  if (!ok) throw invalid(`Invalid program paths for ${entry.name}`);
  return program;
}

const isProgramPath = (rel, program) =>
  program.some((prefix) => rel.startsWith(prefix));

export function programIsAllowed(workspace) {
  return consentState(workspace) === "allowed";
}

export function recordedProgram(owned, program) {
  if (PROGRAM_STATES.has(owned.program)) return owned.program;
  const root = `${skillRoot(owned.name)}/`;
  const present = owned.files.some(
    (file) =>
      file.startsWith(root) && isProgramPath(file.slice(root.length), program),
  );
  if (present) return "installed";
  return "withheld";
}

function readShipped(payloadRoot) {
  const file = join(payloadRoot, "core", "skills-catalog.json");
  if (!existsSync(file)) return [];
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (!Number.isInteger(parsed.schema) || parsed.schema > 1) {
    throw new InstallerError(
      "CATALOG_SCHEMA_NEWER",
      "skills-catalog.json uses a newer schema",
    );
  }
  return (parsed.skills ?? []).map((raw) => validateEntry(raw));
}

function sameSkill(a, b) {
  return (
    a.repo === b.repo &&
    a.path === b.path &&
    a.commit === b.commit &&
    a.license === b.license
  );
}

export const PINNED_NOTE = "(pinned by kit.json, not the catalog)";
export const PINNED_INTERACTIVE_NOTE =
  "Note: skills pinned by kit.json need an interactive run; --yes does not accept them.";

export function loadCatalog(payloadRoot, kit, { trusted = false } = {}) {
  const extra = kit.skills?.thirdParty?.entries ?? [];
  const shippedByName = new Map(
    readShipped(payloadRoot).map((entry) => [entry.name, entry]),
  );
  const merged = new Map(shippedByName);
  const seen = new Set();
  for (const raw of extra) {
    const parsed = validateEntry(raw, { allowEmpty: true });
    if (seen.has(parsed.name)) {
      throw new InstallerError(
        "SKILL_INVALID",
        `kit.json lists the skill ${parsed.name} more than once`,
      );
    }
    seen.add(parsed.name);
    const shipped = shippedByName.get(parsed.name);
    if (shipped === undefined) {
      merged.set(parsed.name, { ...parsed, default: false, program: [] });
    } else if (trusted) {
      const same = sameSkill(shipped, parsed);
      merged.set(parsed.name, {
        ...parsed,
        default: same && shipped.default,
        pinned: !same,
        program: shipped.program,
      });
    } else {
      merged.set(parsed.name, {
        ...shipped,
        autoInstall: parsed.autoInstall,
        stacks: parsed.stacks,
      });
    }
  }
  return [...merged.values()].sort((a, b) => byName(a.name, b.name));
}

function readJsonSafe(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function depNames(pkg) {
  return new Set(
    ["dependencies", "devDependencies", "peerDependencies"].flatMap((key) =>
      pkg && typeof pkg[key] === "object" && pkg[key] !== null
        ? Object.keys(pkg[key])
        : [],
    ),
  );
}

function manifestDirs(repoDir) {
  const dirs = [repoDir];
  for (const entry of readdirSync(repoDir, { withFileTypes: true })) {
    if (
      entry.isDirectory() &&
      !entry.name.startsWith(".") &&
      !SKIPPED_DIRS.has(entry.name)
    ) {
      dirs.push(join(repoDir, entry.name));
    }
  }
  return dirs;
}

export function detectRepoStacks(repoDir) {
  const stacks = new Set();
  for (const dir of manifestDirs(repoDir)) {
    const deps = depNames(readJsonSafe(join(dir, "package.json")));
    const appJson = readJsonSafe(join(dir, "app.json"));
    const expo = deps.has("expo") || (appJson !== null && "expo" in appJson);
    const native = deps.has("react-native");
    const web =
      WEB_DEPS.some((name) => deps.has(name)) ||
      (deps.has("react") && !expo && !native);
    if (expo) stacks.add("expo");
    if (native) stacks.add("react-native");
    if (web) stacks.add("web-ui");
  }
  if (stacks.size > 0) stacks.add("ui");
  return stacks;
}

export function detectStacks(workspace, repos) {
  const stacks = new Set();
  for (const repo of repos) {
    for (const stack of detectRepoStacks(join(workspace, repo)))
      stacks.add(stack);
  }
  return [...stacks].sort(byName);
}

export function selectAutoInstall({ catalog, stacks, kit, manifest }) {
  if (kit.skills?.thirdParty?.autoInstall === false) return [];
  return catalog.filter((entry) => {
    if (!entry.autoInstall) return false;
    const wanted =
      entry.default || entry.stacks.some((stack) => stacks.includes(stack));
    if (!wanted) return false;
    const installed = manifest.thirdPartyGet(entry.name);
    return !(installed && installed.commit === entry.commit);
  });
}

export function pendingOffers({
  payloadRoot,
  kit,
  manifest,
  trusted = false,
  stacks = [],
}) {
  if (kit.skills?.thirdParty?.autoInstall === false) return [];
  const catalog = loadCatalog(payloadRoot, kit, { trusted });
  const offers = [];
  for (const shipped of readShipped(payloadRoot)) {
    if (!shipped.autoInstall) continue;
    const wanted =
      shipped.default || shipped.stacks.some((stack) => stacks.includes(stack));
    if (!wanted) continue;
    if (manifest.thirdPartyGet(shipped.name)) continue;
    const current = catalog.find((entry) => entry.name === shipped.name);
    if (current.autoInstall !== true) continue;
    const kind = shipped.default ? "default" : "stack";
    if (sameSkill(current, shipped)) {
      offers.push({ ...shipped, kind, pinned: false });
    } else if (trusted) {
      offers.push({ ...current, kind, pinned: true });
    } else {
      offers.push({ ...shipped, kind, pinned: false });
    }
  }
  return offers;
}

function fetchFailed(repo, commit, detail) {
  return new InstallerError(
    "FETCH_FAILED",
    `Could not fetch ${repo}${commit ? `@${commit.slice(0, 8)}` : ""}: ${detail}`,
  );
}

const execFileAsync = promisify(execFile);

async function runGit(git, args, { cwd, env, timeoutMs }) {
  try {
    const pending = execFileAsync(git, args, {
      cwd,
      env,
      encoding: "utf8",
      timeout: timeoutMs,
    });
    pending.child.stdin?.end();
    const { stdout } = await pending;
    return stdout;
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new InstallerError("GIT_MISSING", "git is not installed");
    }
    const detail = String(error.stderr ?? error.message)
      .trim()
      .split("\n")[0];
    throw new InstallerError("GIT_FAILED", detail);
  }
}

function collectFetched(root, path, limits) {
  const base = path === "" ? root : join(root, ...path.split("/"));
  if (!existsSync(base) || !lstatSync(base).isDirectory()) {
    throw new InstallerError(
      "SKILL_PATH_MISSING",
      `Path ${path || "(root)"} is not a folder in the fetched commit`,
    );
  }
  const files = [];
  let total = 0;
  const visit = (relativeDir) => {
    for (const entry of readdirSync(join(base, relativeDir), {
      withFileTypes: true,
    })) {
      if (entry.name === ".git" && relativeDir === "") continue;
      const rel = posix.join(relativeDir, entry.name);
      const abs = join(base, rel);
      const stat = lstatSync(abs);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) visit(rel);
      else if (stat.isFile()) {
        total += stat.size;
        if (files.length >= limits.maxFiles || total > limits.maxBytes) {
          throw new InstallerError(
            "SKILL_TOO_LARGE",
            "Skill exceeds the file count or size limit",
          );
        }
        files.push({
          path: rel,
          content: readFileSync(abs),
          executable: (stat.mode & 0o111) !== 0,
        });
      }
    }
  };
  visit("");
  return files.sort((a, b) => byName(a.path, b.path));
}

export function createGitFetcher({
  git = "git",
  remoteBase = "https://github.com/",
  protocols = "https",
  tmpRoot = tmpdir(),
  timeoutMs = 120_000,
  limits = { maxFiles: 500, maxBytes: 8 * 1024 * 1024 },
} = {}) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_ALLOW_PROTOCOL: protocols,
  };
  const remote = (repo) => `${remoteBase}${repo}.git`;
  return {
    async fetch({ repo, path, commit }) {
      validateRepo(repo);
      validatePath(path, { allowEmpty: true });
      validateCommit(commit);
      const dir = mkdtempSync(join(tmpRoot, "mca-fetch-"));
      const run = (args) => runGit(git, args, { cwd: dir, env, timeoutMs });
      try {
        await run(["init", "-q", "--template="]);
        await run(["remote", "add", "origin", remote(repo)]);
        if (path !== "")
          await run(["sparse-checkout", "set", "--no-cone", `/${path}`]);
        await run([
          "fetch",
          "-q",
          "--depth",
          "1",
          "--filter=blob:none",
          "origin",
          commit,
        ]);
        await run([
          "-c",
          "core.symlinks=false",
          "checkout",
          "-q",
          "--detach",
          "FETCH_HEAD",
        ]);
        return collectFetched(dir, path, limits);
      } catch (error) {
        if (error.code === "GIT_FAILED") {
          throw fetchFailed(repo, commit, error.message);
        }
        throw error;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async head({ repo }) {
      validateRepo(repo);
      try {
        const out = await runGit(git, ["ls-remote", remote(repo), "HEAD"], {
          cwd: tmpRoot,
          env,
          timeoutMs,
        });
        const sha = out.split(/\s/)[0];
        return validateCommit(sha);
      } catch (error) {
        if (error.code === "GIT_FAILED") {
          throw fetchFailed(repo, null, error.message);
        }
        throw error;
      }
    },
  };
}

function assertFileShape(files) {
  for (const file of files) {
    const parts = file.path.split("/");
    const unsafe =
      parts.some((part) => part === "" || part === "." || part === "..") ||
      [...file.path].some((char) => isUnprintable(char, { keepTab: false }));
    if (unsafe) throw invalid(`Unsafe file path in skill: ${file.path}`);
  }
  if (!files.some((file) => file.path === "SKILL.md")) {
    throw new InstallerError(
      "SKILL_MISSING",
      "The fetched folder has no SKILL.md at its root",
    );
  }
}

function isLink(abs) {
  try {
    return lstatSync(abs).isSymbolicLink();
  } catch {
    return false;
  }
}

const CLAUDE_LINK_UNAVAILABLE =
  "Windows: no link permission, so Claude Code does not see this skill; Antigravity does";

export function claudeLinkable(platform = process.platform) {
  return platform !== "win32";
}

function ownedFiles(root) {
  const found = [];
  const pending = [""];
  while (pending.length > 0) {
    const relativeDir = pending.pop();
    for (const entry of readdirSync(join(root, relativeDir))) {
      const rel = posix.join(relativeDir, entry);
      const abs = join(root, rel);
      const stat = lstatSync(abs);
      if (stat.isDirectory()) pending.push(rel);
      else if (stat.isFile() && stat.nlink === 1) found.push({ rel, abs });
      else return null;
    }
  }
  return found;
}

function matchesFetched(root, files) {
  const top = lstatSync(root, { throwIfNoEntry: false });
  if (top === undefined || !top.isDirectory()) return false;
  const present = ownedFiles(root);
  if (present === null || present.length !== files.length) return false;
  const found = new Map(present.map((file) => [file.rel, file]));
  return files.every((file) => {
    const seen = found.get(file.path);
    return seen !== undefined && readFileSync(seen.abs).equals(file.content);
  });
}

function takenMessage(name) {
  return `a skill with this name already exists and the kit did not install it; move it aside, or run mca skills remove ${name} to keep yours`;
}

function isOwnClaudeLink(ws, link, dest) {
  const found = lstatSync(join(ws, link), { throwIfNoEntry: false });
  return (
    found !== undefined &&
    found.isSymbolicLink() &&
    readlinkSync(join(ws, link)) === `../../${dest}`
  );
}

function withheldNotice(name) {
  return `${name}: its program (scripts) is not installed until you allow it; run agency.mjs consent impeccable allow in your own terminal, then mca update`;
}

export function installFetched(session, entry, allFiles) {
  const { ws, confinement, manifest, report } = session;
  assertFileShape(allFiles);
  const program = entry.program ?? [];
  const withhold = program.length > 0 && !programIsAllowed(ws);
  const files = withhold
    ? allFiles.filter((file) => !isProgramPath(file.path, program))
    : allFiles;
  const dest = skillRoot(entry.name);
  const owned = manifest.thirdPartyGet(entry.name);
  const taken = lstatSync(join(ws, dest), { throwIfNoEntry: false });
  let flag = taken === undefined ? "wx" : "w";
  if (taken !== undefined && !owned) {
    if (!matchesFetched(join(ws, dest), files)) {
      report.skip(dest, takenMessage(entry.name));
      return false;
    }
    confinement.remove(dest);
    flag = "wx";
  }
  if (owned) {
    if (!removeInstalled(session, owned)) return false;
    flag = "wx";
  }
  for (const file of files) {
    confinement.writeFile(`${dest}/${file.path}`, file.content, {
      mode: file.executable ? 0o755 : 0o644,
      flag,
    });
  }
  const recorded = files.map((file) => `${dest}/${file.path}`);
  const hashes = Object.fromEntries(
    files.map((file) => [`${dest}/${file.path}`, sha256(file.content)]),
  );
  const kit = effectiveKit(ws, session.payloadRoot);
  const claudeOn = kit.harnesses?.claude?.enabled === true;
  if (claudeOn && !claudeLinkable()) {
    report.skip(claudeLink(entry.name), CLAUDE_LINK_UNAVAILABLE);
  }
  if (claudeOn && claudeLinkable()) {
    const link = claudeLink(entry.name);
    if (isOwnClaudeLink(ws, link, dest)) {
      recorded.push(link);
    } else if (existsSync(join(ws, link)) || isLink(join(ws, link))) {
      report.skip(link, "exists and is not a kit link; left alone");
    } else {
      confinement.symlink(`../../${dest}`, link);
      recorded.push(link);
    }
  }
  const programMark = {};
  if (program.length > 0) {
    programMark.program = withhold ? "withheld" : "installed";
  }
  manifest.thirdPartyUpsert({
    name: entry.name,
    repo: entry.repo,
    commit: entry.commit,
    license: entry.license,
    files: recorded,
    hashes,
    ...programMark,
  });
  if (withhold) report.notice(withheldNotice(entry.name));
  report.change(
    owned ? "update" : "install",
    dest,
    `${entry.repo}@${entry.commit.slice(0, 8)} (${entry.license})`,
  );
  return true;
}

export function locallyEdited(session, owned) {
  const dest = skillRoot(owned.name);
  if (!owned.hashes) return [`${dest} (no recorded hashes)`];
  const root = join(session.ws, dest);
  const present = existsSync(root)
    ? listTree(root).map((file) => [`${dest}/${file.rel}`, file])
    : [];
  const found = new Map(present);
  const changed = Object.entries(owned.hashes)
    .filter(([path]) => {
      const file = found.get(path);
      return (
        file === undefined ||
        file.link !== undefined ||
        sha256(readFileSync(file.abs)) !== owned.hashes[path]
      );
    })
    .map(([path]) => path);
  const added = present
    .map(([path]) => path)
    .filter((path) => !(path in owned.hashes));
  return [...changed, ...added];
}

export function removeInstalled(
  session,
  owned,
  { force = Boolean(session.options.force) } = {},
) {
  const { ws, locked, manifest, report } = session;
  const dest = skillRoot(owned.name);
  const edited = force ? [] : locallyEdited(session, owned);
  if (edited.length > 0) {
    report.skip(
      dest,
      `edited locally (${edited.slice(0, 3).join(", ")}); kept, use --force to overwrite`,
      true,
    );
    return false;
  }
  const link = claudeLink(owned.name);
  if (owned.files.includes(link) && isLink(join(ws, link))) {
    locked.remove(link);
  }
  if (force) {
    for (const rel of owned.files) {
      const present = lstatSync(join(ws, rel), { throwIfNoEntry: false });
      if (rel !== link && present !== undefined) moveAside(session, rel);
    }
  } else if (existsSync(join(ws, dest))) {
    locked.remove(dest);
  }
  manifest.thirdPartyRemove(owned.name);
  report.change("remove", dest);
  return true;
}

function upsertKitEntry(session, entry) {
  const config = readKitConfig(session.ws);
  if (config === null) return;
  const wasSealed = isSealed(session.ws, session.manifest.inputs);
  config.skills = config.skills ?? {};
  config.skills.thirdParty = config.skills.thirdParty ?? {};
  const entries = (config.skills.thirdParty.entries ?? []).filter(
    (item) => item.name !== entry.name,
  );
  config.skills.thirdParty.entries = [...entries, entryFields(entry)].sort(
    (a, b) => byName(a.name, b.name),
  );
  session.confinement.writeFile(
    KIT_REL,
    `${JSON.stringify(config, null, 2)}\n`,
  );
  if (wasSealed) {
    session.manifest.setInput(KIT_REL, hashInput(session.ws, KIT_REL));
  }
  session.report.change("update", KIT_REL, `skills entry ${entry.name}`);
}

export const NETWORK_CODES = new Set(["FETCH_FAILED", "GIT_MISSING"]);

export async function installAuto(
  session,
  entries,
  fetcher,
  steps = plainSteps,
) {
  steps.add(entries.length);
  for (const [index, entry] of entries.entries()) {
    try {
      await steps.step(
        `Installing ${entry.name} (${index + 1}/${entries.length})`,
        async () => {
          const files = await fetcher.fetch({
            repo: entry.repo,
            path: entry.path,
            commit: entry.commit,
          });
          installFetched(session, entry, files);
        },
      );
    } catch (error) {
      if (!(error instanceof InstallerError)) throw error;
      if (NETWORK_CODES.has(error.code)) {
        session.report.notice(
          `Third-party skills skipped (${error.message}). Run mca skills add <name> later.`,
        );
        return;
      }
      session.report.notice(`Skill ${entry.name} skipped: ${error.message}`);
    }
  }
}

export async function listSkills(
  session,
  { catalog, fetcher, steps = plainSteps },
) {
  steps.add(1);
  return steps.step("Checking installed skills against upstream", () =>
    collectSkills(session, { catalog, fetcher }),
  );
}

async function collectSkills(session, { catalog, fetcher }) {
  const heads = new Map();
  let offline = false;
  const rows = [];
  for (const owned of session.manifest.thirdPartyList()) {
    let latest = null;
    if (fetcher && !offline) {
      if (!heads.has(owned.repo)) {
        try {
          heads.set(owned.repo, await fetcher.head({ repo: owned.repo }));
        } catch {
          offline = true;
        }
      }
      latest = heads.get(owned.repo) ?? null;
    }
    rows.push({
      name: owned.name,
      repo: owned.repo,
      commit: owned.commit,
      license: owned.license,
      latest,
      newer: latest !== null && latest !== owned.commit,
    });
  }
  const available = catalog.filter(
    (entry) => !session.manifest.thirdPartyGet(entry.name),
  );
  return { rows, available, offline };
}

export function parseSkillSpec(spec) {
  const parts = spec.split("/");
  if (parts.length < 2) return null;
  const repo = validateRepo(parts.slice(0, 2).join("/"));
  const path = validatePath(parts.slice(2).join("/"), { allowEmpty: true });
  const name = (path === "" ? parts[1] : parts.at(-1)).toLowerCase();
  if (!NAME_RE.test(name))
    throw invalid(`Cannot derive a skill name from ${spec}`);
  return { repo, path, name };
}

export async function addSkill(
  session,
  { spec, catalog, fetcher, confirm, steps = plainSteps },
) {
  const known = catalog.find((entry) => entry.name === spec);
  let entry = known;
  steps.add(known ? 2 : 3);
  if (!known) {
    const parsed = parseSkillSpec(spec);
    if (parsed === null) {
      throw new InstallerError(
        "SKILL_UNKNOWN",
        `Unknown skill ${spec}; use a catalog name or owner/repo[/path]`,
      );
    }
    const commit = await steps.step(
      `Resolving the latest commit of ${parsed.repo}`,
      () => fetcher.head({ repo: parsed.repo }),
    );
    entry = validateEntry(
      {
        ...parsed,
        license: "unknown",
        stacks: [],
        commit,
        autoInstall: false,
      },
      { allowEmpty: true },
    );
    entry.program =
      catalog.find((item) => item.name === entry.name)?.program ?? [];
    const ok = await confirm(
      `Install ${entry.name} from ${entry.repo}@${commit.slice(0, 8)} (license unknown, check the source)?`,
    );
    if (!ok) {
      session.report.notice(`Skipped ${entry.name}`);
      return false;
    }
  }
  if (known?.pinned) {
    const ok = await confirm(
      `Install ${known.name} (${known.license}) from ${known.repo}@${known.commit.slice(0, 8)} path ${known.path} ${PINNED_NOTE}?`,
      { explicit: true },
    );
    if (!ok) {
      session.report.notice(`Skipped ${known.name}`);
      return false;
    }
  }
  const files = await steps.step(`Fetching ${entry.name}`, () =>
    fetcher.fetch({
      repo: entry.repo,
      path: entry.path,
      commit: entry.commit,
    }),
  );
  const done = await steps.step(`Installing ${entry.name}`, () =>
    installFetched(session, entry, files),
  );
  if (done && !known) upsertKitEntry(session, entry);
  return done;
}

function summarize(installed, files) {
  const before = new Map(
    listTree(installed).map((file) => [file.rel, entryDigest(file)]),
  );
  const after = new Map(files.map((file) => [file.path, sha256(file.content)]));
  const added = [...after.keys()].filter((path) => !before.has(path));
  const removed = [...before.keys()].filter((path) => !after.has(path));
  const changed = [...after.keys()].filter(
    (path) => before.has(path) && before.get(path) !== after.get(path),
  );
  return { added, removed, changed };
}

export async function updateSkills(
  session,
  { name, catalog, fetcher, confirm, print, steps = plainSteps },
) {
  const owned = session.manifest
    .thirdPartyList()
    .filter((item) => name === undefined || item.name === name);
  if (name !== undefined && owned.length === 0) {
    throw new InstallerError(
      "SKILL_NOT_INSTALLED",
      `${name} is not a kit-installed skill`,
    );
  }
  steps.add(owned.length);
  let updated = 0;
  for (const item of owned) {
    const applied = await steps.step(`Checking ${item.name}`, () =>
      updateOne(session, { item, catalog, fetcher, confirm, print }),
    );
    if (applied) updated += 1;
  }
  return updated;
}

function withholdProgram(session, owned, program) {
  const { ws, locked, manifest, report } = session;
  const root = `${skillRoot(owned.name)}/`;
  const dropped = owned.files.filter(
    (file) =>
      file.startsWith(root) && isProgramPath(file.slice(root.length), program),
  );
  for (const rel of dropped) {
    const abs = join(ws, rel);
    const present = lstatSync(abs, { throwIfNoEntry: false });
    if (present === undefined) continue;
    const clean =
      present.isFile() && owned.hashes?.[rel] === sha256(readFileSync(abs));
    if (clean) locked.remove(rel);
    else moveAside(session, rel);
    pruneEmpty(session, rel);
  }
  const hashes = Object.fromEntries(
    Object.entries(owned.hashes ?? {}).filter(
      ([rel]) => !dropped.includes(rel),
    ),
  );
  manifest.thirdPartyUpsert({
    ...owned,
    files: owned.files.filter((file) => !dropped.includes(file)),
    hashes,
    program: "withheld",
  });
  report.change("update", skillRoot(owned.name), "program removed");
}

async function installProgram(session, { owned, base, program, fetcher }) {
  const { ws, confinement, manifest, report } = session;
  const fetched = await fetcher.fetch({
    repo: owned.repo,
    path: base.path,
    commit: owned.commit,
  });
  assertFileShape(fetched);
  const dest = skillRoot(owned.name);
  const files = [...owned.files];
  const hashes = { ...owned.hashes };
  let complete = true;
  for (const file of fetched.filter((item) =>
    isProgramPath(item.path, program),
  )) {
    const rel = `${dest}/${file.path}`;
    if (lstatSync(join(ws, rel), { throwIfNoEntry: false }) !== undefined) {
      report.skip(rel, "exists and the kit did not install it; left alone");
      complete = false;
      continue;
    }
    confinement.writeFile(rel, file.content, {
      mode: file.executable ? 0o755 : 0o644,
      flag: "wx",
    });
    files.push(rel);
    hashes[rel] = sha256(file.content);
  }
  manifest.thirdPartyUpsert({
    ...owned,
    files,
    hashes,
    program: complete ? "installed" : "withheld",
  });
  report.change("update", dest, "program installed");
}

async function reconcileProgram(session, { item, base, fetcher }) {
  const program = base?.program ?? [];
  if (program.length === 0) return;
  const want = programIsAllowed(session.ws) ? "installed" : "withheld";
  const have = recordedProgram(item, program);
  if (want === have) {
    if (item.program !== want) {
      session.manifest.thirdPartyUpsert({ ...item, program: want });
    }
    return;
  }
  if (want === "withheld") withholdProgram(session, item, program);
  else await installProgram(session, { owned: item, base, program, fetcher });
}

async function updateOne(session, { item, catalog, fetcher, confirm, print }) {
  const base = catalog.find((entry) => entry.name === item.name);
  await reconcileProgram(session, { item, base, fetcher });
  item = session.manifest.thirdPartyGet(item.name);
  const head = await fetcher.head({ repo: item.repo });
  if (head === item.commit) {
    print(`${item.name}: up to date (${item.commit.slice(0, 8)})`);
    return false;
  }
  if (!base) {
    throw new InstallerError(
      "SKILL_UNKNOWN",
      `${item.name} has no source entry in the catalog or kit.json`,
    );
  }
  const next = { ...base, commit: head, license: item.license };
  const files = await fetcher.fetch({
    repo: next.repo,
    path: next.path,
    commit: head,
  });
  const diff = summarize(join(session.ws, skillRoot(item.name)), files);
  print(
    `${item.name}: ${item.commit.slice(0, 8)} -> ${head.slice(0, 8)} (${diff.added.length} added, ${diff.changed.length} changed, ${diff.removed.length} removed)`,
  );
  print(
    `  compare: https://github.com/${item.repo}/compare/${item.commit}...${head}`,
  );
  for (const path of diff.added) print(`  + ${path}`);
  for (const path of diff.changed) print(`  ~ ${path}`);
  for (const path of diff.removed) print(`  - ${path}`);
  if (!(await confirm(`Update ${item.name}?`, { kind: "skill-update" })))
    return false;
  if (!installFetched(session, next, files)) return false;
  upsertKitEntry(session, next);
  return true;
}

function entryFields(entry) {
  return {
    name: entry.name,
    repo: entry.repo,
    path: entry.path,
    license: entry.license,
    stacks: entry.stacks,
    default: entry.default,
    commit: entry.commit,
    autoInstall: entry.autoInstall,
  };
}

export function removeSkill(session, { name, catalog }) {
  const owned = session.manifest.thirdPartyGet(name);
  const base = catalog.find((entry) => entry.name === name);
  if (!owned && !base) {
    throw new InstallerError(
      "SKILL_NOT_INSTALLED",
      `${name} is not a kit-installed skill`,
    );
  }
  if (owned) removeInstalled(session, owned);
  if (base)
    upsertKitEntry(session, { ...entryFields(base), autoInstall: false });
  return { installed: owned !== undefined && owned !== null };
}
