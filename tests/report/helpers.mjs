import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EventEmitter } from "node:events";
import { makeTempDir } from "../helpers/temp-dir.mjs";

export const REPORTS = ".agents/state/reports";

export function page({ head = "", body = "", lang = ' lang="en"' } = {}) {
  return `<!doctype html>\n<html${lang}>\n<head>\n<meta charset="utf-8">\n<title>Report</title>\n${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

export function makeReportWorkspace() {
  const root = makeTempDir("mca-report-");
  mkdirSync(join(root, ".agents", "state", "reports"), { recursive: true });
  return root;
}

export function writeAt(root, rel, content) {
  const full = join(root, ...rel.split("/"));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

export function capture() {
  const out = [];
  const err = [];
  return {
    out,
    err,
    write: (text) => out.push(text),
    writeErr: (text) => err.push(text),
  };
}

export function fakeSpawn({ fail = null } = {}) {
  const calls = [];
  const spawn = (file, args, options) => {
    const child = new EventEmitter();
    child.unrefCalled = false;
    child.unref = () => {
      child.unrefCalled = true;
    };
    calls.push({ file, args, options, child });
    process.nextTick(() => {
      if (fail === null) child.emit("spawn");
      else child.emit("error", fail);
    });
    return child;
  };
  return { spawn, calls };
}

export function filledTemplate(template) {
  return template
    .replace("{{title}}", "Sample plan")
    .replace("{{kind}}", "plan")
    .replace("{{source}}", ".agents/state/plans/sample.md")
    .replace("{{date}}", "2026-12-09")
    .replace("{{toc}}", '<ol><li><a href="#s1">One</a></li></ol>')
    .replace("{{body}}", '<section id="s1"><h2>One</h2><p>Text</p></section>')
    .replace("{{footer}}", "Checks run");
}
