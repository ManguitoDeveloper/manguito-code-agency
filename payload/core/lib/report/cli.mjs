import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { resolveWorkspace } from "../compiler/workspace.mjs";
import { checkTarget } from "./check.mjs";
import { embedImage, EmbedError, InlineError, inlineEmbeds } from "./embed.mjs";
import { openFile } from "./open.mjs";
import { stripUnprintable } from "../printable.mjs";
import { ReportPathError } from "./paths.mjs";

export const usage = [
  "agency.mjs report check <file|folder> [--workspace <dir>]",
  "agency.mjs report open <file> [--workspace <dir>]",
  "agency.mjs report embed <image> [--workspace <dir>]",
  "agency.mjs report inline <file> [--workspace <dir>]",
].join("\n");

const line = (path, number, rule) =>
  `${stripUnprintable(path)}:${number} ${rule}\n`;

function verdict({ workspace, cwd, target, kind }) {
  try {
    const checked = checkTarget({ workspace, cwd, target, kind });
    const failed = checked.results.filter((r) => r.problems.length > 0);
    return { checked, failed, error: null };
  } catch (error) {
    if (error instanceof ReportPathError) {
      return { checked: null, failed: [], error };
    }
    throw error;
  }
}

function report(result, io) {
  if (result.error !== null) {
    io.writeErr(line(result.error.rel, 0, result.error.rule));
    return 1;
  }
  const { results } = result.checked;
  if (results.length === 0) {
    io.writeErr(line(result.checked.location.rel, 0, "no-html-files"));
    return 1;
  }
  for (const entry of results) {
    if (entry.problems.length === 0)
      io.write(`ok ${stripUnprintable(entry.rel)}\n`);
    for (const problem of entry.problems) {
      io.writeErr(line(problem.path, problem.line, problem.rule));
    }
  }
  return result.failed.length === 0 ? 0 : 1;
}

async function runOpen(context, io, deps) {
  const result = verdict({ ...context, kind: "file" });
  if (result.error !== null || result.failed.length > 0) {
    return report(result, io);
  }
  const { abs } = result.checked.location;
  const folder = verdict({ ...context, target: dirname(abs), kind: "folder" });
  if (folder.error !== null || folder.failed.length > 0) {
    return report(folder, io);
  }
  io.write(`${pathToFileURL(abs).href}\n`);
  const opened = await openFile(abs, deps);
  if (opened.error === null) return 0;
  if (opened.error.code === "ENOENT") {
    io.writeErr(
      `${stripUnprintable(opened.program)} not found; open the link above yourself\n`,
    );
    return 0;
  }
  io.writeErr(
    `${stripUnprintable(opened.program)} failed: ${stripUnprintable(opened.error.message)}\n`,
  );
  return 1;
}

function runEmbed(context, io) {
  try {
    io.write(`${embedImage(context)}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof EmbedError)) throw error;
    io.writeErr(line(error.rel, 0, error.rule));
    return 1;
  }
}

function runInline(context, io) {
  try {
    const { rel, count } = inlineEmbeds(context);
    io.write(`inlined ${count} placeholder(s) in ${stripUnprintable(rel)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof ReportPathError) {
      io.writeErr(line(error.rel, 0, error.rule));
      return 1;
    }
    if (!(error instanceof InlineError)) throw error;
    for (const problem of error.problems) {
      io.writeErr(line(problem.rel, 0, problem.rule));
    }
    return 1;
  }
}

export async function runReportCommand(argv, deps = {}) {
  const io = {
    write: deps.write ?? ((text) => process.stdout.write(text)),
    writeErr: deps.writeErr ?? ((text) => process.stderr.write(text)),
  };
  const cwd = deps.cwd ?? process.cwd();
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { workspace: { type: "string" } },
  });
  const [command, target, ...extra] = positionals;
  const known = ["check", "open", "embed", "inline"].includes(command);
  if (!known || target === undefined || extra.length > 0) {
    io.writeErr(`Usage: ${usage.split("\n").join("\n       ")}\n`);
    return 2;
  }
  const workspace = resolveWorkspace({ workspace: values.workspace, cwd });
  const context = { workspace, cwd, target };
  if (command === "embed") return runEmbed(context, io);
  if (command === "inline") return runInline(context, io);
  if (command === "check") {
    return report(verdict({ ...context, kind: "any" }), io);
  }
  return runOpen(context, io, {
    platform: deps.platform ?? process.platform,
    env: deps.env ?? process.env,
    workspace,
    spawn: deps.spawn,
    exists: deps.exists,
    realpath: deps.realpath,
  });
}
