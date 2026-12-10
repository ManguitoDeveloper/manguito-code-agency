import { createShellChecker } from "../../payload/core/lib/hooks/guard-shell.mjs";
import { NeedsConfirm } from "../../payload/core/lib/hooks/paths.mjs";
import { slashPath } from "./platform.mjs";
import { makeTempDir } from "./temp-dir.mjs";

export const DEVICES = [
  ["a device path", String.raw`\\.\GLOBALROOT\x`],
  ["a local share", String.raw`\\localhost\c$\x`],
];

export const BASH_DEVICES = [
  ...DEVICES,
  ["an extended device path", String.raw`\\?\GLOBALROOT\x`],
];

export function makeConfirmingChecker() {
  const home = makeTempDir("mca-scan-home-");
  const workspace = makeTempDir("mca-scan-ws-");
  const kit = `${workspace}/.agents/kit.json`;
  const ctx = { config: {}, workspace, homedir: home, repoDirs: () => [] };
  const confirming = (abs) =>
    abs.includes("GLOBALROOT") || abs.includes("localhost");
  const readOnly = (abs) => {
    if (confirming(abs)) throw new NeedsConfirm("confirm the device path");
    return slashPath(abs).endsWith("/.agents/kit.json")
      ? "the kit file is read-only"
      : null;
  };
  const kitFolder = (abs) => {
    if (confirming(abs)) throw new NeedsConfirm("confirm the device path");
    return null;
  };
  return {
    home,
    workspace,
    kit,
    check: createShellChecker(ctx, readOnly, kitFolder),
  };
}
