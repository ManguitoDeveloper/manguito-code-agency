import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { adapters } from "../../payload/core/lib/hooks/adapters/index.mjs";
import { ensureLockKey, sealLock } from "../../src/installer/lock-seal.mjs";
import { runHook } from "../../payload/core/lib/hooks/run.mjs";
import { folderInputs } from "../../payload/core/lib/workspace-integrity.mjs";
import { agencyBin, makeWorkspace, realCore } from "./compiler-fixture.mjs";
import { jsonText, shellWords } from "./platform.mjs";
import { makeTempDir } from "./temp-dir.mjs";

export { agencyBin, realCore };

const fixturesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "hooks",
  "fixtures",
);
const LINE_COMMENT = ` ${"/".repeat(2)} narration`;

function judgedCommand(stdin) {
  try {
    const input = JSON.parse(stdin);
    const command =
      input.tool_input?.command ?? input.toolCall?.args?.CommandLine;
    return typeof command === "string" ? command : null;
  } catch {
    return null;
  }
}

function corpusLine(command, world) {
  const text = command
    .split(world.workspace)
    .join("{ws}")
    .split(world.home)
    .join("{home}");
  const leaks = [tmpdir(), realpathSync.native(tmpdir()), homedir()];
  return leaks.some((leak) => text.includes(leak)) ? null : text;
}

function recordCorpus(world, stdin) {
  const out = process.env.MCA_GUARD_CORPUS_OUT;
  if (!out) return;
  const command = judgedCommand(stdin);
  if (command === null || command === "") return;
  const line = corpusLine(command, world);
  if (line !== null) appendFileSync(out, `${JSON.stringify(line)}\n`);
}

export const EMPTY_LOCK = {
  schema: 1,
  engineVersion: null,
  entries: [],
  thirdParty: [],
};

export function writeSealedLock(world, body = EMPTY_LOCK) {
  const key = ensureLockKey(world.engine);
  const sealed = sealLock(
    { inputs: folderInputs(world.workspace), ...body },
    { key, workspace: world.workspace },
  );
  writeFileSync(
    join(world.workspace, ".agents", "kit.lock.json"),
    JSON.stringify(sealed),
  );
}

export function markerCommand(dir, marker) {
  const script = join(dir, "mark.mjs");
  writeFileSync(
    script,
    'import { writeFileSync } from "node:fs";\nwriteFileSync(process.argv[2], "x");\n',
  );
  return shellWords(process.execPath, script, marker);
}

export function registerWorkspace(workspace, engine, core = realCore) {
  const kitPath = join(workspace, ".agents", "kit.json");
  const kit = JSON.parse(readFileSync(kitPath, "utf8"));
  kit.engine = { ...kit.engine, home: engine };
  writeFileSync(kitPath, `${JSON.stringify(kit, null, 2)}\n`);
  const registryPath = join(engine, "workspaces.json");
  const registry = existsSync(registryPath)
    ? JSON.parse(readFileSync(registryPath, "utf8"))
    : { schema: 1, workspaces: [] };
  registry.workspaces.push({ path: realpathSync.native(workspace) });
  writeFileSync(registryPath, JSON.stringify(registry));
  const link = join(workspace, ".agents", "core");
  if (core !== null && !existsSync(link)) symlinkSync(core, link);
}

export function makeHookWorld({ kit = {}, files = {} } = {}) {
  const workspace = realpathSync.native(makeWorkspace({ kit, files }));
  const home = makeTempDir("mca-hook-home-");
  const engine = join(home, "engine");
  const hooksDir = join(home, "queue");
  mkdirSync(join(workspace, "alpha", ".git"), { recursive: true });
  mkdirSync(join(workspace, "alpha", "src"), { recursive: true });
  mkdirSync(engine, { recursive: true });
  registerWorkspace(workspace, engine);
  const env = {
    HOME: home,
    USERPROFILE: home,
    MCA_ENGINE_HOME: engine,
    AGENCY_HOOKS_DIR: hooksDir,
  };
  const made = {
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
        .replaceAll("__WS__", jsonText(workspace))
        .replaceAll("__TRANSCRIPT__", jsonText(this.transcript))
        .replaceAll("{{LINE_COMMENT}}", LINE_COMMENT);
      return JSON.stringify({ ...JSON.parse(text), ...extra });
    },
    silent: (harness, event) => adapters[harness].passOutput(event),
    run(harness, event, stdin, extraEnv = {}) {
      recordCorpus(made, stdin);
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
      recordCorpus(made, stdin);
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
    reseal(body) {
      writeSealedLock(made, body);
    },
    cleanup() {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
  writeSealedLock(made);
  return made;
}

export function parseOut(stdout) {
  return stdout === "" ? null : JSON.parse(stdout);
}

export function guardDriver(world) {
  const decide = (stdin) =>
    parseOut(world.run("claude", "pre-tool", stdin))?.hookSpecificOutput
      .permissionDecision ?? "pass";
  const timed = (call) => {
    const started = Date.now();
    const decision = call();
    return { decision, ms: Date.now() - started };
  };
  return {
    timed,
    shell: (command, cwd = world.workspace) =>
      decide(
        world.fixture("claude", "pre-tool-bash", {
          cwd,
          tool_input: { command },
        }),
      ),
    powershell: (command, cwd = world.workspace) =>
      decide(
        world.fixture("claude", "pre-tool-bash", {
          tool_name: "PowerShell",
          cwd,
          tool_input: { command },
        }),
      ),
    antigravity: (command, cwd = world.workspace) => {
      const out = world.run(
        "antigravity",
        "pre-tool",
        world.fixture("antigravity", "pre-tool-run-command", {
          cwd,
          toolCall: {
            id: "call-1",
            name: "run_command",
            args: { CommandLine: command },
          },
        }),
      );
      const decision = JSON.parse(out).decision;
      return decision === "allow" ? "pass" : decision;
    },
    write: (path, content = "x", tool = "Write") =>
      decide(
        world.fixture("claude", "pre-tool-write", {
          tool_name: tool,
          tool_input: { file_path: path, content },
        }),
      ),
    mcp: (tool_name, tool_input) =>
      decide(
        world.fixture("claude", "pre-tool-write", { tool_name, tool_input }),
      ),
  };
}
