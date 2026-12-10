import { parseArgs } from "node:util";
import { resolveWorkspace } from "../compiler/workspace.mjs";
import { consentState } from "./impeccable-consent.mjs";

export const usage = "agency.mjs consent impeccable [--workspace <dir>]";

export function runConsentCommand(argv, deps = {}) {
  const write = deps.write ?? ((text) => process.stdout.write(text));
  const writeErr = deps.writeErr ?? ((text) => process.stderr.write(text));
  const cwd = deps.cwd ?? process.cwd();
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { workspace: { type: "string" } },
  });
  if (positionals.length !== 1 || positionals[0] !== "impeccable") {
    writeErr(`Usage: ${usage}\n`);
    return 2;
  }
  const workspace = resolveWorkspace({ workspace: values.workspace, cwd });
  write(`${consentState(workspace)}\n`);
  return 0;
}
