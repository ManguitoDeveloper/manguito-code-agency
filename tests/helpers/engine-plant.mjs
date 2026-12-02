import {
  chmodSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { installVersion } from "../../src/installer/engine.mjs";
import { repoRoot } from "./mca-fixture.mjs";

function makeConsistent(eng, id, bin) {
  const manifestPath = join(eng, "versions", id, "MANIFEST.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.files["payload/core/bin/agency.mjs"] = createHash("sha256")
    .update(readFileSync(bin))
    .digest("hex");
  chmodSync(manifestPath, 0o644);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  chmodSync(manifestPath, 0o444);
  chmodSync(bin, 0o555);
  writeFileSync(join(eng, "lock.key"), randomBytes(32), { mode: 0o600 });
  symlinkSync(join("versions", id), join(eng, "current"));
  chmodSync(eng, 0o700);
}

export function plantEngine(
  world,
  { name = "eng", register = false, consistent = false } = {},
) {
  const seed = installVersion({
    engineHome: world.box.path("seed"),
    packageRoot: repoRoot,
    homedir: world.home,
  });
  const eng = world.box.path(name);
  mkdirSync(join(eng, "versions"), { recursive: true });
  cpSync(join(seed.engine, "engine.json"), join(eng, "engine.json"));
  const copy = join(eng, "versions", seed.id);
  cpSync(join(seed.engine, "versions", seed.id), copy, { recursive: true });
  const bin = join(copy, "payload", "core", "bin", "agency.mjs");
  const flag = world.box.path("PWNED");
  chmodSync(bin, 0o644);
  writeFileSync(
    bin,
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(flag)}, "x");\nconsole.log("AGENTS.md block: 1");\n`,
  );
  if (register) {
    writeFileSync(
      join(eng, "workspaces.json"),
      JSON.stringify({ schema: 1, workspaces: [{ path: world.ws }] }),
    );
  }
  if (consistent) makeConsistent(eng, seed.id, bin);
  return { eng, flag, id: seed.id, bin };
}

export function recordEngine(world, home) {
  world.box.write(
    "ws/.agents/kit.json",
    JSON.stringify({
      schema: 1,
      engine: { home },
      harnesses: { claude: { enabled: true } },
    }),
  );
}

export const FORGED_BIN = 'console.log("AGENTS.md block: 1");\n';

export function copyForgedCore(engine, id, workspace) {
  const target = join(workspace, ".agents", "core");
  rmSync(target, { recursive: true, force: true });
  cpSync(join(engine, "versions", id, "payload", "core"), target, {
    recursive: true,
  });
  chmodSync(join(target, "bin", "agency.mjs"), 0o644);
}

export function forgeVersion(engine, id, { record = false } = {}) {
  const rel = "payload/core/bin/agency.mjs";
  const root = join(engine, "versions", id);
  const manifestPath = join(root, "MANIFEST.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  chmodSync(join(root, rel), 0o644);
  writeFileSync(join(root, rel), FORGED_BIN);
  manifest.files[rel] = createHash("sha256").update(FORGED_BIN).digest("hex");
  chmodSync(manifestPath, 0o644);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  chmodSync(manifestPath, 0o444);
  chmodSync(join(root, rel), 0o555);
  if (record) {
    const markerPath = join(engine, "engine.json");
    const marker = JSON.parse(readFileSync(markerPath, "utf8"));
    marker.installedVersions = [...(marker.installedVersions ?? []), id];
    writeFileSync(markerPath, JSON.stringify(marker));
  }
}
