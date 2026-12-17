import { InstallerError } from "./confine.mjs";
import { applyConfig, writeKitSetting, writeLock } from "./apply.mjs";
import {
  KIT_REL,
  effectiveKit,
  permissionsSetting,
  readKitConfig,
  recordPermissions,
} from "./manifest.mjs";
import { detectWorkspaceStacks, readPermissionsCatalog } from "./stacks.mjs";
import { isSealed } from "./surface.mjs";
import { readRegularFile } from "../../payload/core/lib/hooks/regular-file.mjs";
import {
  claudeAllowPath,
  claudeSettingsRel,
} from "../../payload/core/lib/compiler/settings/claude.mjs";

export const PERMISSIONS_UNANSWERED_NOTE =
  "Note: permissions are not answered in this workspace; run mca permissions on in your own terminal, or mca permissions off.";

export const FOLDER_PERMISSIONS_NOTE =
  "Note: this folder asks for permissions on, which needs a person at the keyboard; the setting was left unset. Run mca permissions on in your own terminal, or mca permissions off.";

export const PERMISSIONS_QUESTION =
  "Let the agent run these read and check commands without asking?";

const SETTINGS_MAX_BYTES = 1024 * 1024;
const MAX_INLINE_RULES = 12;
const REGEX_SPECIALS = new Set("\\^$.|?*+()[]{}");

const WHEN = {
  always: () => true,
  "github-remote": (repos) => repos.some((repo) => repo.github),
  "package-scripts": (repos) =>
    repos.some((repo) => repo.packageManager !== null),
  "ecosystem-marker": (repos) =>
    repos.some((repo) => repo.ecosystems.length > 0),
};

function unsafeRule(rule) {
  return new InstallerError(
    "CATALOG_INVALID",
    `permissions.json would allow a command it never allows: ${rule}`,
  );
}

function formOf(catalog, key) {
  const form = catalog.harnessForms?.[key];
  if (typeof form !== "string") {
    throw new InstallerError(
      "CATALOG_INVALID",
      `permissions.json is invalid: harnessForms.${key} is missing`,
    );
  }
  return form;
}

function fill(form, token, value) {
  return form.replaceAll(token, () => value);
}

function escapeText(text) {
  let escaped = "";
  for (const char of text) {
    escaped += REGEX_SPECIALS.has(char) ? `\\${char}` : char;
  }
  return escaped;
}

function scriptForms(spec, pm, name) {
  const forms = [...spec.forms];
  if (spec.directForms && (spec.directOnly ?? []).includes(name)) {
    forms.push(...spec.directForms);
  }
  return forms.map((form) => fill(fill(form, "{pm}", pm), "{s}", name));
}

function scriptPlan(catalog, repos) {
  const rules = [];
  const blocked = new Set();
  for (const [pm, spec] of Object.entries(catalog.packageManagers)) {
    const users = repos.filter((repo) => repo.packageManager === pm);
    for (const name of catalog.scripts.names) {
      const allowed = users.some((repo) => repo.scripts.allowed.includes(name));
      const screened = users.some((repo) =>
        repo.scripts.screened.some((item) => item.name === name),
      );
      if (screened) blocked.add(`${pm}\0${name}`);
      if (allowed && !screened) rules.push(...scriptForms(spec, pm, name));
    }
  }
  return { rules, blocked };
}

function ecosystemRules(catalog, repos) {
  const present = new Set(repos.flatMap((repo) => repo.ecosystems));
  return catalog.ecosystems
    .filter((entry) => present.has(entry.id))
    .flatMap((entry) => entry.exact);
}

function wrapRule(catalog, rule, platform) {
  const wrapped = [fill(formOf(catalog, "claudeBash"), "{rule}", rule)];
  if (platform === "win32") {
    wrapped.push(fill(formOf(catalog, "claudePowerShell"), "{rule}", rule));
  }
  return wrapped;
}

function repoSummary(catalog, repo, blocked, platform) {
  const spec = catalog.packageManagers[repo.packageManager];
  const leftOut = repo.scripts.screened.map((item) => ({
    ...item,
    items: wrapRules(
      catalog,
      scriptForms(spec, repo.packageManager, item.name),
      platform,
    ),
  }));
  const allowed = [];
  for (const name of repo.scripts.allowed) {
    if (!blocked.has(`${repo.packageManager}\0${name}`)) {
      allowed.push(name);
      continue;
    }
    leftOut.push({
      name,
      reason: "another repo with the same package manager screens it",
      items: wrapRules(
        catalog,
        scriptForms(spec, repo.packageManager, name),
        platform,
      ),
    });
  }
  return {
    name: repo.name,
    packageManager: repo.packageManager,
    allowed,
    leftOut,
    ecosystems: repo.ecosystems,
    github: repo.github,
  };
}

function wrapRules(catalog, rules, platform) {
  return rules.flatMap((rule) => wrapRule(catalog, rule, platform));
}

function groupRules(group, catalog, repos, plan) {
  if (group.source === "scripts") return plan.rules;
  if (group.source === "ecosystems") return ecosystemRules(catalog, repos);
  return group.rules ?? [];
}

export function analyzeWorkspace({
  workspace,
  payloadRoot,
  platform = process.platform,
}) {
  const catalog = readPermissionsCatalog(payloadRoot);
  const repos = detectWorkspaceStacks(workspace, catalog);
  const plan = scriptPlan(catalog, repos);
  const groups = [];
  for (const group of catalog.groups) {
    if (!WHEN[group.when]?.(repos)) continue;
    const bash = [...new Set(groupRules(group, catalog, repos, plan))];
    const tools = group.tools ?? [];
    if (bash.length + tools.length === 0) continue;
    for (const rule of [...bash, ...tools]) {
      if (catalog.neverAllowed.includes(rule)) throw unsafeRule(rule);
    }
    groups.push({
      id: group.id,
      bash,
      tools,
      items: [...tools, ...wrapRules(catalog, bash, platform)],
    });
  }
  return {
    platform,
    catalog,
    groups,
    repos: repos
      .filter(
        (repo) =>
          repo.packageManager !== null ||
          repo.ecosystems.length > 0 ||
          repo.github,
      )
      .map((repo) =>
        repo.packageManager === null
          ? { ...repo, allowed: [], leftOut: [] }
          : repoSummary(catalog, repo, plan.blocked, platform),
      ),
    items: [...new Set(groups.flatMap((group) => group.items))],
  };
}

export function rulesFor(analysis, state) {
  if (state === "on") return analysis.items;
  if (state === "off") return [];
  return null;
}

function antigravityRule(catalog, rule, platform) {
  const starred = rule.endsWith(" *");
  const base = starred ? rule.slice(0, -2) : rule;
  if (!starred) {
    return fill(
      formOf(catalog, "antigravityExact"),
      "{pattern}",
      escapeText(base),
    );
  }
  if (platform === "win32") {
    return fill(
      formOf(catalog, "antigravityWindows"),
      "{pattern}",
      escapeText(base),
    );
  }
  return fill(formOf(catalog, "antigravityPosix"), "{rule}", base);
}

export function antigravityRules(analysis) {
  const bash = analysis.groups.flatMap((group) => group.bash);
  const covered = new Set(
    bash.filter((rule) => rule.endsWith(" *")).map((rule) => rule.slice(0, -2)),
  );
  return bash
    .filter((rule) => !covered.has(rule))
    .map((rule) => antigravityRule(analysis.catalog, rule, analysis.platform));
}

export function antigravityLines(analysis) {
  const rules = antigravityRules(analysis);
  if (rules.length === 0) return [];
  return [
    "Antigravity keeps its allow rules in its own settings; the kit never writes them. To get the same rules there, add:",
    ...rules.map((rule) => `  ${rule}`),
  ];
}

const HEADERS = {
  on: (count) =>
    `Permissions: on (${count} rules the agent runs without asking)`,
  off: () => "Permissions: off (the kit adds no allow rules)",
  pending: (count) =>
    `Permissions: not set yet; these ${count} rules would be added if you allow them`,
};

function groupLine(group) {
  const all = [...group.bash, ...group.tools];
  if (all.length > MAX_INLINE_RULES) {
    return `  ${group.id}: ${all.length} rules, listed per repo below`;
  }
  return `  ${group.id}: ${all.join(", ")}`;
}

function repoLine(repo) {
  const parts = [];
  if (repo.packageManager !== null) {
    parts.push(
      `${repo.packageManager}, allowed ${repo.allowed.join(", ") || "none"}`,
    );
  }
  if (repo.ecosystems.length > 0) parts.push(repo.ecosystems.join(", "));
  if (repo.github) parts.push("GitHub remote");
  const left = repo.leftOut.map((item) => `${item.name} (${item.reason})`);
  if (left.length > 0) parts.push(`left out ${left.join("; ")}`);
  return `  ${repo.name}: ${parts.join("; ")}`;
}

export function permissionLines(analysis, state, { detail = true } = {}) {
  const header = HEADERS[state] ?? HEADERS.pending;
  const lines = [header(analysis.items.length)];
  if (state === "off" || !detail) return lines;
  lines.push(...analysis.groups.map(groupLine));
  lines.push(...analysis.repos.map(repoLine));
  return lines;
}

export function permissionNotes(kit, analysis) {
  const lines = [];
  if (kit.harnesses?.claude?.enabled === true) {
    lines.push(
      "Note: Claude Code applies these allow rules after you accept its folder trust prompt for this workspace.",
    );
  }
  if (kit.harnesses?.antigravity?.enabled === true) {
    lines.push(...antigravityLines(analysis));
  }
  return lines;
}

export function syncAllowRules(session, { platform } = {}) {
  const { ws, manifest, payloadRoot } = session;
  if (!isSealed(ws, manifest.inputs)) return null;
  const state = permissionsSetting(effectiveKit(ws, payloadRoot));
  if (state === null) return null;
  if (state === "off") return [];
  return analyzeWorkspace({ workspace: ws, payloadRoot, platform }).items;
}

export function setPermissions(session, mode, { platform } = {}) {
  const config = readKitConfig(session.ws);
  if (config === null) {
    throw new InstallerError("NOT_A_WORKSPACE", `No ${KIT_REL} here`);
  }
  if (recordPermissions(config, mode)) {
    writeKitSetting(session, config);
    session.report.change("update", KIT_REL, `permissions.defaults ${mode}`);
  }
  const analysis = analyzeWorkspace({
    workspace: session.ws,
    payloadRoot: session.payloadRoot,
    platform,
  });
  session.options = {
    ...session.options,
    allowRules: rulesFor(analysis, mode),
  };
  applyConfig(session);
  writeLock(session);
  return analysis;
}

function ownRuleCount(session, active) {
  const text = readRegularFile(
    `${session.ws}/${claudeSettingsRel}`,
    SETTINGS_MAX_BYTES,
  );
  if (text === null) return null;
  try {
    const list = JSON.parse(text).permissions?.allow;
    if (!Array.isArray(list)) return 0;
    return list.filter((rule) => !active.includes(rule)).length;
  } catch {
    return null;
  }
}

function listLines(title, rules) {
  if (rules.length === 0) return [];
  return [`${title} (${rules.length}):`, ...rules.map((rule) => `  ${rule}`)];
}

export function showPermissions(session, { antigravity, platform } = {}) {
  const kit = effectiveKit(session.ws, session.payloadRoot);
  const setting = permissionsSetting(kit);
  const entry = session.manifest.get(claudeSettingsRel);
  const active = entry?.items?.[claudeAllowPath] ?? [];
  const declined = entry?.declined?.[claudeAllowPath] ?? [];
  const own = ownRuleCount(session, active);
  const state = setting ?? "not set yet";
  const lines = [`Permissions: ${state}`];
  lines.push(...listLines("Allow rules the kit added", active));
  lines.push(...listLines("Rules you removed, never added again", declined));
  lines.push(`Your own allow rules: ${own === null ? "unknown" : own}`);
  if (antigravity) {
    lines.push(
      ...antigravityLines(
        analyzeWorkspace({
          workspace: session.ws,
          payloadRoot: session.payloadRoot,
          platform,
        }),
      ),
    );
  }
  return lines;
}

function staleWarnings(analysis, active) {
  const explained = new Set();
  const warnings = [];
  for (const repo of analysis.repos) {
    for (const item of repo.leftOut) {
      const held = item.items.filter((rule) => active.includes(rule));
      if (held.length === 0) continue;
      held.forEach((rule) => explained.add(rule));
      warnings.push(
        `${repo.name}: script ${item.name} ${item.reason}; run mca update to drop its rule`,
      );
    }
  }
  const rest = active.filter(
    (rule) => !analysis.items.includes(rule) && !explained.has(rule),
  );
  if (rest.length > 0) {
    warnings.push(
      `${rest.length} allow rule(s) no longer apply (${rest.join(", ")}); run mca update to drop them`,
    );
  }
  return warnings;
}

function activeGroups(analysis, active) {
  return analysis.groups
    .filter((group) => group.items.some((rule) => active.includes(rule)))
    .map((group) => group.id);
}

export function permissionsHealth({ ws, root, lock, platform }) {
  const kit = effectiveKit(ws, root);
  const setting = permissionsSetting(kit);
  if (kit.permissions?.defaults !== undefined && setting === null) {
    return [
      {
        status: "warn",
        message:
          'permissions.defaults in kit.json must be "on" or "off"; no rules are added',
      },
    ];
  }
  if (setting === null) {
    return [
      {
        status: "warn",
        message:
          "not answered yet; run mca update to be asked, or mca permissions on or off",
      },
    ];
  }
  if (setting === "off") {
    return [{ status: "ok", message: "off; the kit adds no allow rules" }];
  }
  const analysis = analyzeWorkspace({
    workspace: ws,
    payloadRoot: root,
    platform,
  });
  const entry = lock.entries.find((item) => item.path === claudeSettingsRel);
  const active = entry?.items?.[claudeAllowPath] ?? [];
  const declined = entry?.declined?.[claudeAllowPath] ?? [];
  const results = staleWarnings(analysis, active).map((message) => ({
    status: "warn",
    message,
  }));
  const missing = analysis.items.filter(
    (rule) => !active.includes(rule) && !declined.includes(rule),
  );
  const claudeOn = kit.harnesses?.claude?.enabled === true;
  if (claudeOn && missing.length > 0) {
    results.push({
      status: "warn",
      message: `${missing.length} kit allow rule(s) are not in ${claudeSettingsRel} yet; run mca update`,
    });
  }
  if (results.length > 0) return results;
  const groups = activeGroups(analysis, active).join(", ") || "none";
  return [
    {
      status: "ok",
      message: `on; ${active.length} rules active (${groups})`,
    },
  ];
}
