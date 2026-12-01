import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { adapters } from "../../payload/core/lib/hooks/adapters/index.mjs";
import { runHook } from "../../payload/core/lib/hooks/run.mjs";
import { agencyBin, makeWorkspace, realCore } from "./compiler-fixture.mjs";

export { agencyBin, realCore };

const fixturesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "hooks",
  "fixtures",
);
const LINE_COMMENT = ` ${"/".repeat(2)} narration`;

export function makeHookWorld({ kit = {}, files = {} } = {}) {
  const workspace = realpathSync(makeWorkspace({ kit, files }));
  const home = realpathSync(mkdtempSync(join(tmpdir(), "mca-hook-home-")));
  const engine = join(home, "engine");
  const hooksDir = join(home, "queue");
  mkdirSync(join(workspace, "alpha", ".git"), { recursive: true });
  mkdirSync(join(workspace, "alpha", "src"), { recursive: true });
  mkdirSync(engine, { recursive: true });
  const env = {
    HOME: home,
    MCA_ENGINE_HOME: engine,
    AGENCY_HOOKS_DIR: hooksDir,
  };
  return {
    workspace,
    home,
    engine,
    hooksDir,
    env,
    transcript: join(home, "transcript.jsonl"),
    fixture(harness, name, extra = {}) {
      const text = readFileSync(
        join(fixturesDir, harness, `${name}.json`),
        "utf8",
      )
        .replaceAll("__WS__", workspace)
        .replaceAll("__TRANSCRIPT__", this.transcript)
        .replaceAll("{{LINE_COMMENT}}", LINE_COMMENT);
      return JSON.stringify({ ...JSON.parse(text), ...extra });
    },
    silent: (harness, event) => adapters[harness].passOutput(event),
    run(harness, event, stdin, extraEnv = {}) {
      return runHook({
        harness,
        event,
        stdin,
        env: { ...process.env, ...env, ...extraEnv },
      });
    },
    spawn(
      harness,
      event,
      stdin,
      { cwd = workspace, bin = agencyBin, extraEnv = {} } = {},
    ) {
      const started = process.hrtime.bigint();
      const result = spawnSync(
        process.execPath,
        [bin, "hook", "--harness", harness, "--event", event],
        {
          cwd,
          input: stdin,
          encoding: "utf8",
          env: { ...process.env, ...env, ...extraEnv },
        },
      );
      return {
        stdout: result.stdout,
        stderr: result.stderr,
        status: result.status,
        ms: Number(process.hrtime.bigint() - started) / 1e6,
      };
    },
    writeTranscript({ bytes = 0, ageMinutes = 0 } = {}) {
      writeFileSync(this.transcript, "x".repeat(bytes));
      const then = new Date(Date.now() - ageMinutes * 60_000);
      utimesSync(this.transcript, then, then);
    },
    cleanup() {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
}

export function parseOut(stdout) {
  return stdout === "" ? null : JSON.parse(stdout);
}
