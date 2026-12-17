import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseJsonObject } from "../json-object.mjs";
import { hasLine } from "../compiler/managed-block.mjs";
import { readRegularFile } from "../hooks/regular-file.mjs";
import { isPlainFile, plainProblem } from "../safe-path.mjs";
import {
  LEGACY_CLI_FORWARD,
  LEGACY_CLI_REL,
  LEGACY_CLI_TAIL,
  LEGACY_GROUP_PREFIX,
  LEGACY_SKILL_PREFIX,
  LEGACY_SKILL_ROOTS,
} from "../legacy-names.mjs";

const OVERLAY_DIRS = [".agents/overlay/rules", ".agents/overlay/roles"];
const OLD_COMMAND = /\/agency-[a-z0-9]/;
const OLD_MARKERS = ["<!-- agency:begin -->", "<!-- agency:end -->"];
const MAX_TEXT_BYTES = 1024 * 1024;

function readText(ws, rel) {
  return isPlainFile(ws, rel)
    ? readRegularFile(join(ws, rel), MAX_TEXT_BYTES)
    : null;
}

function names(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function overlayNames(ws, dir) {
  return plainProblem(ws, dir, { kind: "folder" }) === null
    ? names(join(ws, dir))
    : [];
}

function leftoverSkills(ws, recorded) {
  return LEGACY_SKILL_ROOTS.flatMap((root) =>
    names(join(ws, root))
      .filter((name) => name.startsWith(LEGACY_SKILL_PREFIX))
      .map((name) => `${root}/${name}`),
  ).map((path) =>
    recorded.has(path)
      ? `${path} (run mca update)`
      : `${path} (not recorded by the kit and left alone; delete it by hand)`,
  );
}

function leftoverHooks(ws) {
  const found = [];
  const settings = readText(ws, ".claude/settings.json");
  if (settings?.includes(LEGACY_CLI_TAIL)) {
    found.push(".claude/settings.json hook lines (run mca update)");
  }
  const text = readText(ws, ".agents/hooks.json");
  const parsed = text === null ? null : parseJsonObject(text);
  const groups = parsed?.ok ? Object.keys(parsed.value) : [];
  if (groups.some((name) => name.startsWith(LEGACY_GROUP_PREFIX))) {
    found.push(".agents/hooks.json agency-* groups (run mca update)");
  }
  return found;
}

function leftoverCli(ws) {
  const abs = join(ws, LEGACY_CLI_REL);
  const stat = lstatSync(abs, { throwIfNoEntry: false });
  if (stat === undefined) return [];
  const forward =
    stat.isFile() &&
    readRegularFile(abs, LEGACY_CLI_FORWARD.length) === LEGACY_CLI_FORWARD;
  return forward
    ? []
    : [
        `${LEGACY_CLI_REL} is the old CLI, not the forward (run mca upgrade --force)`,
      ];
}

function leftoverMarkers(ws) {
  return ["AGENTS.md", "CLAUDE.md"]
    .filter((file) => {
      const text = readText(ws, file);
      return text !== null && OLD_MARKERS.some((line) => hasLine(text, line));
    })
    .map((file) => `${file} agency: markers (run mca update)`);
}

function leftoverOverlays(ws) {
  return OVERLAY_DIRS.flatMap((dir) =>
    overlayNames(ws, dir)
      .filter((name) => name.endsWith(".md"))
      .filter((name) => OLD_COMMAND.test(readText(ws, `${dir}/${name}`) ?? ""))
      .map((name) => `${dir}/${name} names an /agency-* command (edit it)`),
  );
}

export function checkRenamed(add, { ws, lock }) {
  const recorded = new Set(lock.entries.map((entry) => entry.path));
  const found = [
    ...leftoverSkills(ws, recorded),
    ...leftoverHooks(ws),
    ...leftoverCli(ws),
    ...leftoverMarkers(ws),
    ...leftoverOverlays(ws),
  ];
  if (found.length === 0) {
    add("renamed", "ok", "no agency-* names left");
  } else {
    add("renamed", "warn", `old agency names left: ${found.join("; ")}`);
  }
}
