import { spawn, spawnSync } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agencyBin, makeHookWorld } from "./hooks-fixture.mjs";

const workerPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "memory-worker.mjs",
);

export function makeMemoryWorld(options) {
  const world = makeHookWorld(options);
  const memoryDir = join(world.workspace, ".agents", "memory");
  const entriesDir = join(memoryDir, "entries");
  return {
    ...world,
    memoryDir,
    entriesDir,
    cli(args, extra = {}) {
      return spawnSync(process.execPath, [agencyBin, "memory", ...args], {
        cwd: world.workspace,
        encoding: "utf8",
        env: { ...process.env, ...world.env },
        ...extra,
      });
    },
    spawnWorker(label, count) {
      return new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [workerPath, world.workspace, label, String(count)],
          { env: { ...process.env, ...world.env }, stdio: "pipe" },
        );
        let stderr = "";
        child.stderr.on("data", (chunk) => {
          stderr += chunk;
        });
        child.on("exit", (code) =>
          code === 0 ? resolve() : reject(new Error(stderr)),
        );
      });
    },
    entryFiles() {
      try {
        return readdirSync(entriesDir).filter((name) => name.endsWith(".md"));
      } catch {
        return [];
      }
    },
    index() {
      return readFileSync(join(memoryDir, "MEMORY.md"), "utf8");
    },
    indexLines() {
      return this.index().split("\n").filter(Boolean);
    },
    journalLines() {
      return readFileSync(join(memoryDir, "journal.jsonl"), "utf8")
        .split("\n")
        .filter(Boolean);
    },
    indexMtime() {
      return statSync(join(memoryDir, "MEMORY.md")).mtimeMs;
    },
    writeEntry(slug, text) {
      mkdirSync(entriesDir, { recursive: true });
      writeFileSync(join(entriesDir, `${slug}.md`), text);
    },
    ageIndex(seconds) {
      const when = new Date(Date.now() - seconds * 1000);
      utimesSync(join(memoryDir, "MEMORY.md"), when, when);
    },
  };
}

export function handWritten(name, description) {
  return `---\nname: ${name}\ndescription: ${description}\ntype: fact\n---\nbody\n`;
}

export function addArgs(name, extra = []) {
  return [
    "add",
    "--name",
    name,
    "--description",
    `about ${name}`,
    "--type",
    "fact",
    ...extra,
  ];
}
