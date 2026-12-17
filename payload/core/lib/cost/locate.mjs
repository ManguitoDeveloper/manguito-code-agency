import { lstatSync, readdirSync } from "node:fs";
import { homedir as osHomedir } from "node:os";
import { isAbsolute, join } from "node:path";

const SESSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PROJECT_NAME = /^[A-Za-z0-9._-]{1,200}$/;
const MAX_NAME = 200;
const MAX_PROJECTS = 10000;
const MAX_SUBAGENTS = 2000;
const MAX_FILES = 20000;

export function sessionIdFrom(env) {
  const id = env.CLAUDE_CODE_SESSION_ID;
  return typeof id === "string" && SESSION_ID.test(id)
    ? id.toLowerCase()
    : null;
}

export function configDir(env, homedir = osHomedir()) {
  const own = env.CLAUDE_CONFIG_DIR;
  if (typeof own === "string" && own !== "" && isAbsolute(own)) return own;
  return join(homedir, ".claude");
}

export function projectName(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}

function isRegular(path) {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path) {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function safeList(dir, limit) {
  try {
    return readdirSync(dir).sort().slice(0, limit);
  } catch {
    return [];
  }
}

function candidateNames(env, cwd) {
  const names = [];
  const own = env.CLAUDE_CODE_PROJECT_DIR_NAME;
  if (
    typeof env.CLAUDE_CONFIG_DIR === "string" &&
    typeof own === "string" &&
    PROJECT_NAME.test(own)
  ) {
    names.push(own);
  }
  const derived = projectName(cwd);
  if (derived.length <= MAX_NAME) names.push(derived);
  return names;
}

export function subagentFiles(projectDir, sessionId) {
  const dir = join(projectDir, sessionId, "subagents");
  const files = [];
  for (const name of safeList(dir, MAX_SUBAGENTS * 4)) {
    if (!name.startsWith("agent-") || !name.endsWith(".jsonl")) continue;
    const agentId = name.slice("agent-".length, -".jsonl".length);
    const path = join(dir, name);
    if (!AGENT_ID.test(agentId) || !isRegular(path)) continue;
    files.push({
      agentId,
      path,
      metaPath: join(dir, `agent-${agentId}.meta.json`),
    });
    if (files.length >= MAX_SUBAGENTS) break;
  }
  return files;
}

function located(projectDir, sessionId) {
  return {
    ok: true,
    main: join(projectDir, `${sessionId}.jsonl`),
    projectDir,
    subagents: subagentFiles(projectDir, sessionId),
  };
}

export function locateSession({ sessionId, projectsDir, env, cwd }) {
  for (const name of candidateNames(env, cwd)) {
    const projectDir = join(projectsDir, name);
    if (isRegular(join(projectDir, `${sessionId}.jsonl`))) {
      return located(projectDir, sessionId);
    }
  }
  const found = safeList(projectsDir, MAX_PROJECTS).filter((name) =>
    isRegular(join(projectsDir, name, `${sessionId}.jsonl`)),
  );
  if (found.length === 1)
    return located(join(projectsDir, found[0]), sessionId);
  return { ok: false, count: found.length };
}

export function recentTranscripts(projectsDir, sinceMs, skipSession) {
  const files = [];
  const add = (path, sessionId) => {
    try {
      if (lstatSync(path).mtimeMs >= sinceMs) files.push({ path, sessionId });
    } catch {
      return;
    }
  };
  for (const project of safeList(projectsDir, MAX_PROJECTS)) {
    const projectDir = join(projectsDir, project);
    if (!isDirectory(projectDir)) continue;
    for (const name of safeList(projectDir, MAX_FILES)) {
      if (files.length >= MAX_FILES) return files;
      if (name.endsWith(".jsonl")) {
        const sessionId = name.slice(0, -".jsonl".length);
        if (SESSION_ID.test(sessionId) && sessionId !== skipSession) {
          if (isRegular(join(projectDir, name)))
            add(join(projectDir, name), sessionId);
        }
      } else if (SESSION_ID.test(name) && name !== skipSession) {
        for (const agent of subagentFiles(projectDir, name)) {
          add(agent.path, name);
        }
      }
    }
  }
  return files;
}
