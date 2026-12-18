import { join } from "node:path";
import { classifyLink, payloadSource } from "./links.mjs";
import { LEGACY_SKILL_PATH } from "../../payload/core/lib/legacy-names.mjs";

function retireSkills(session) {
  const { ws, manifest, report, locked, engineRoot } = session;
  let removed = false;
  for (const entry of manifest.list()) {
    if (!LEGACY_SKILL_PATH.test(entry.path)) continue;
    const found = classifyLink({
      abs: join(ws, entry.path),
      rel: entry.path,
      expected: entry.target ?? "",
      engineRoot,
      entry: entry.mode === "copied" ? entry : undefined,
      source: payloadSource(engineRoot, entry.path),
    });
    if (found.state === "foreign") {
      report.skip(entry.path, "not a kit link or copy; left alone");
    } else if (found.state !== "absent") {
      locked.remove(entry.path);
      report.change("remove", entry.path);
      removed = true;
    }
    manifest.remove(entry.path);
  }
  return removed;
}

export function retireRenamed(session) {
  if (retireSkills(session)) {
    session.report.notice(
      `restart open agent sessions in ${session.ws}; they still call agency.mjs, which forwards to mca.mjs until 0.3.0`,
    );
  }
}
