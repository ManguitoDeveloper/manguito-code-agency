import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCostCommand } from "../../payload/core/lib/cost/cli.mjs";
import { makeTempDir } from "./temp-dir.mjs";
import { writeTranscript } from "./transcript-turn.mjs";

export const SESSION = "11111111-2222-4333-8444-555555555555";
export const OTHER_SESSION = "99999999-8888-4777-8666-555555555555";
export const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
export const PROJECT = "-work-space";

export function makeWorld() {
  const root = makeTempDir("mca-cost-");
  const config = join(root, "config");
  const projects = join(config, "projects");
  mkdirSync(projects, { recursive: true });
  const env = { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: SESSION };
  return { root, config, projects, env, cwd: join(root, "work", "space") };
}

export function projectDir(world, project = PROJECT) {
  const dir = join(world.projects, project);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function touch(path) {
  const when = new Date(NOW);
  utimesSync(path, when, when);
}

export function writeMain(world, entries, { session = SESSION, project } = {}) {
  const path = join(projectDir(world, project), `${session}.jsonl`);
  writeTranscript(path, entries);
  touch(path);
  return path;
}

export function writeAgent(world, agentId, entries, meta, session = SESSION) {
  const dir = join(projectDir(world), session, "subagents");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `agent-${agentId}.jsonl`);
  writeTranscript(path, entries);
  touch(path);
  if (meta !== undefined) {
    writeFileSync(
      join(dir, `agent-${agentId}.meta.json`),
      JSON.stringify(meta),
    );
  }
  return path;
}

export function runCost(world, argv = [], deps = {}) {
  const out = [];
  const err = [];
  const code = runCostCommand(argv, {
    env: world.env,
    cwd: world.cwd,
    homedir: join(world.root, "home"),
    now: () => NOW,
    write: (text) => out.push(text),
    writeErr: (text) => err.push(text),
    ...deps,
  });
  return { code, out: out.join(""), err: err.join("") };
}

export function runJson(world, deps) {
  const result = runCost(world, ["--json"], deps);
  return { ...result, data: result.out === "" ? null : JSON.parse(result.out) };
}
