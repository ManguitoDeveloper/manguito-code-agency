import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { repoRoot } from "./mca-fixture.mjs";
import { listVersions, verifyVersion } from "../../src/installer/engine.mjs";

const ENGINE_PREFIX = "@engine/";

export function plantLinks(world, links) {
  for (const [rel, target] of links) {
    const abs = join(world.ws, rel);
    mkdirSync(dirname(abs), { recursive: true });
    rmSync(abs, { recursive: true, force: true });
    const inEngine = target.startsWith(ENGINE_PREFIX);
    symlinkSync(
      inEngine
        ? join(world.engine, target.slice(ENGINE_PREFIX.length))
        : target,
      abs,
    );
  }
}

export function runMcaProcess(world, argv, { timeout = 10000 } = {}) {
  const result = spawnSync(
    process.execPath,
    [join(repoRoot, "bin", "mca.mjs"), ...argv],
    {
      cwd: world.ws,
      env: {
        PATH: world.box.mkdir("empty-path"),
        HOME: world.home,
        MCA_ENGINE_HOME: world.engine,
      },
      encoding: "utf8",
      timeout,
    },
  );
  return {
    code: result.status,
    out: result.stdout,
    err: result.stderr,
    timedOut: result.error?.code === "ETIMEDOUT",
  };
}

export function enginesClean(world) {
  return listVersions(world.engine).every(
    ({ id }) => verifyVersion(world.engine, id).clean,
  );
}

export function versionsUntouched(world) {
  const known = listVersions(world.engine).map(({ id }) => id);
  const root = join(world.engine, "versions");
  if (!existsSync(root)) return true;
  return readdirSync(root).length === known.length;
}
