import { existsSync } from "node:fs";
import { homedir as osHomedir } from "node:os";
import { join } from "node:path";
import { InstallerError } from "./confine.mjs";
import { requireEngine } from "./engine.mjs";
import { openSession, writeLock } from "./apply.mjs";
import { effectiveKit, permissionsSetting } from "./manifest.mjs";
import {
  PERMISSIONS_QUESTION,
  PERMISSIONS_UNANSWERED_NOTE,
  analyzeWorkspace,
  permissionLines,
  permissionNotes,
  setPermissions,
} from "./permissions.mjs";
import {
  NETWORK_CODES,
  PINNED_INTERACTIVE_NOTE,
  PINNED_NOTE,
  installFetched,
  loadCatalog,
  detectStacks,
  pendingOffers,
  retireSuperseded,
  retiredNotice,
  updateSkills,
} from "./skills.mjs";
import { resolveProgramConsent } from "./consent-ask.mjs";
import { findChildRepos } from "./detect.mjs";
import { isSealed } from "./surface.mjs";
import { runUpgrade } from "./upgrade.mjs";
import { plainSteps } from "./steps.mjs";

const OFFLINE_NOTE = "Note: skill checks skipped (offline or git unavailable).";
const NOT_INTERACTIVE_NOTE =
  "Note: this shell is not interactive, so every question was answered no; rerun with --yes to accept.";
const OUTSIDE_NOTE =
  "Note: run mca update inside a workspace to update its skills.";

const OFFER_LABEL = {
  default: "New default skill",
  stack: "New skill for your stack",
};

function sourceLine(entry) {
  const pinned = entry.pinned ? `  ${PINNED_NOTE}` : "";
  const path = entry.pinned ? `  path ${entry.path}` : "";
  const tree = [entry.commit, entry.path].filter(Boolean).join("/");
  return `${OFFER_LABEL[entry.kind]}: ${entry.name}  ${entry.repo}@${entry.commit.slice(0, 8)}  license ${entry.license}${path}  https://github.com/${entry.repo}/tree/${tree}${pinned}`;
}

async function offerSkills(
  session,
  { kit, trusted, io, fetcher, steps, consent },
) {
  const failures = [];
  for (const entry of pendingOffers({
    payloadRoot: session.payloadRoot,
    kit,
    manifest: session.manifest,
    trusted,
    stacks: detectStacks(session.ws, findChildRepos(session.ws)),
  })) {
    io.print(sourceLine(entry));
    const accepted = await io.confirm(
      `Install ${entry.name} (${entry.license})?`,
      { explicit: entry.pinned, kind: "skill-offer" },
    );
    if (!accepted) continue;
    if (entry.program?.length > 0) {
      await resolveProgramConsent(session.ws, entry.name, {
        ...consent,
        print: io.print,
      });
    }
    steps.add(1);
    try {
      await steps.step(`Installing ${entry.name}`, async () => {
        const files = await fetcher.fetch({
          repo: entry.repo,
          path: entry.path,
          commit: entry.commit,
          limits: entry.limits,
        });
        installFetched(session, entry, files);
      });
    } catch (error) {
      if (!(error instanceof InstallerError)) throw error;
      if (NETWORK_CODES.has(error.code)) throw error;
      failures.push(`${error.message} [${error.code}]`);
    }
  }
  return failures;
}

async function updateWorkspaceSkills(path, context) {
  const { engineDir, homedir, now, fetcher, io, steps, consent } = context;
  const session = openSession({ workspace: path, engineDir, homedir, now });
  const kit = effectiveKit(session.ws, session.payloadRoot);
  const trusted = isSealed(session.ws, session.manifest.inputs);
  const catalog = loadCatalog(session.payloadRoot, kit, {
    trusted,
    onRetired: retiredNotice(io.print),
  });
  const outcome = { offline: false, failures: [] };
  const attempt = async (work) => {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof InstallerError)) throw error;
      if (NETWORK_CODES.has(error.code)) outcome.offline = true;
      else outcome.failures.push(`${error.message} [${error.code}]`);
    }
  };
  try {
    for (const owned of session.manifest.thirdPartyList()) {
      const gated = catalog.find((entry) => entry.name === owned.name);
      if (gated?.program?.length > 0) {
        await resolveProgramConsent(session.ws, owned.name, {
          ...consent,
          print: io.print,
        });
      }
    }
    await attempt(async () => {
      const count = await updateSkills(session, {
        catalog,
        fetcher,
        confirm: io.confirm,
        print: io.print,
        steps,
      });
      if (count > 0) io.print(`Updated ${count} skill(s).`);
    });
    if (!outcome.offline) {
      await attempt(async () => {
        outcome.failures.push(
          ...(await offerSkills(session, {
            kit,
            trusted,
            io,
            fetcher,
            steps,
            consent,
          })),
        );
      });
    }
    retireSuperseded(session, { catalog, print: io.print });
  } finally {
    writeLock(session);
  }
  io.report(session.report);
  return outcome;
}

async function askPermissions(path, context) {
  const { engineDir, homedir, now, io, yes, interactive, platform } = context;
  const session = openSession({
    workspace: path,
    engineDir,
    homedir,
    now,
    options: { claudeVersion: context.claudeVersion },
  });
  const kit = effectiveKit(session.ws, session.payloadRoot);
  if (permissionsSetting(kit) !== null) return;
  if (!interactive) {
    io.print(PERMISSIONS_UNANSWERED_NOTE);
    return;
  }
  const analysis = analyzeWorkspace({
    workspace: session.ws,
    payloadRoot: session.payloadRoot,
    platform,
  });
  let allow = yes;
  if (!yes) {
    io.print(`Permissions in ${path}`);
    for (const line of permissionLines(analysis, "pending")) io.print(line);
    allow = await io.ask(PERMISSIONS_QUESTION);
  }
  const mode = allow ? "on" : "off";
  setPermissions(session, mode, { platform });
  io.report(session.report);
  if (allow) {
    for (const line of permissionNotes(kit, analysis)) io.print(line);
  }
}

function unsyncedNote(upgrade, workspace) {
  const listed = upgrade.workspaces.find((item) => item.path === workspace);
  if (listed !== undefined) {
    return `Note: ${workspace} did not sync (${listed.reason}); run mca init there.`;
  }
  if (existsSync(join(workspace, ".agents", "kit.json"))) {
    return `Note: ${workspace} is a kit workspace that is not registered with this engine; run mca init there.`;
  }
  return `Note: ${workspace} is not a kit workspace; run mca init there.`;
}

function skillTargets({ upgrade, workspace, all, io }) {
  const synced = upgrade.workspaces
    .filter((item) => item.status === "synced")
    .map((item) => item.path);
  if (all) return synced;
  if (workspace === null) {
    io.print(OUTSIDE_NOTE);
    return [];
  }
  if (!synced.includes(workspace)) {
    io.print(unsyncedNote(upgrade, workspace));
    return [];
  }
  return [workspace];
}

export async function runUpdate({
  engineHome,
  packageRoot,
  homedir = osHomedir(),
  now = Date.now,
  steps = plainSteps,
  workspace = null,
  all = false,
  yes = false,
  platform,
  interactive = true,
  ownTerminal = interactive,
  allowScripts = [],
  fetcher,
  io,
  claudeVersion = null,
  force = false,
}) {
  const upgrade = await runUpgrade({
    engineHome,
    packageRoot,
    homedir,
    now,
    steps,
    noteDefaults: (path) => !all && path !== workspace,
    claudeVersion,
    force,
  });
  io.upgraded(upgrade);
  const engineDir = requireEngine({ engineHome: upgrade.engine, homedir });
  let asked = 0;
  let pinnedDeclined = 0;
  const confirm = async (question, { explicit = false, kind } = {}) => {
    if (yes && !explicit) return true;
    if (!interactive && explicit) pinnedDeclined += 1;
    else asked += 1;
    if (!interactive) return false;
    return io.confirm(question, { explicit, kind });
  };
  const context = {
    engineDir,
    homedir,
    now,
    fetcher,
    steps,
    io: { ...io, confirm },
    consent: { allow: allowScripts, yes, ownTerminal, ask: io.confirm },
  };
  const permissionsContext = {
    engineDir,
    homedir,
    now,
    yes,
    interactive,
    platform,
    claudeVersion,
    io: { print: io.print, report: io.report, ask: io.confirm },
  };
  const failures = [];
  let offline = false;
  for (const path of skillTargets({ upgrade, workspace, all, io })) {
    await askPermissions(path, permissionsContext);
    if (all) io.print(`Skills in ${path}`);
    const outcome = await updateWorkspaceSkills(path, context);
    failures.push(...outcome.failures);
    if (outcome.offline) {
      offline = true;
      break;
    }
  }
  if (offline) io.print(OFFLINE_NOTE);
  if (asked > 0 && !interactive) io.print(NOT_INTERACTIVE_NOTE);
  if (pinnedDeclined > 0) io.print(PINNED_INTERACTIVE_NOTE);
  for (const failure of failures) io.printError(`mca: ${failure}`);
  return { upgrade, failed: failures.length > 0 };
}
