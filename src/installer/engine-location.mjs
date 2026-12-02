import { homedir as osHomedir } from "node:os";

const ONEDRIVE_SEGMENT = /(^|[\\/])OneDrive[^\\/]*([\\/]|$)/i;

function folded(path) {
  return path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

function isUnder(path, root) {
  return folded(path).startsWith(`${folded(root)}/`);
}

export function engineLocationWarnings(
  dir,
  { platform = process.platform, homedir = osHomedir() } = {},
) {
  const warnings = [];
  if (platform === "win32" && !isUnder(dir, homedir)) {
    warnings.push(
      `${dir} is outside your user profile (${homedir}); on Windows the engine's lock.key is protected only by the profile folder's permissions, so other local users may be able to read it. Keep the engine under your profile`,
    );
  }
  if (ONEDRIVE_SEGMENT.test(dir)) {
    warnings.push(
      `${dir} is inside a OneDrive folder; sync conflicts and placeholder files can break the engine. Pass --engine <dir> to place it outside OneDrive`,
    );
  }
  return warnings;
}

export function missingParentHint(parent, platform = process.platform) {
  const base = `The default engine parent folder ${parent} does not exist. Pass --engine <dir> or set MCA_ENGINE_HOME.`;
  if (platform !== "win32") return base;
  return `${base} If OneDrive moved your Documents folder, create ${parent} or pass --engine <dir> with a folder outside OneDrive.`;
}
