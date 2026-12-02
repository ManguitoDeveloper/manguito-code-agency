import {
  chmodSync,
  cpSync,
  mkdirSync,
  readFileSync,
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
