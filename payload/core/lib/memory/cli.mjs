import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { findWorkspace } from "../hooks/config.mjs";
import { MemoryError } from "./errors.mjs";
import {
  addEntry,
  listIndex,
  rebuildIndex,
  supersedeEntry,
  updateEntry,
} from "./store.mjs";

export const usage = [
  "agency.mjs memory add --name <text> --description <text> --type <rule|fact|decision|gotcha|preference> [--body <text> | --body-file <path|->]",
  "agency.mjs memory update <slug> --rev <n> [--description <text>] [--type <type>] [--body <text> | --body-file <path|->]",
  "agency.mjs memory supersede <slug> --name <text> --description <text> --type <type> [--body <text> | --body-file <path|->]",
  "agency.mjs memory list",
  "agency.mjs memory rebuild",
  "common options: [--workspace <dir>] [--author <role>] [--harness <id>] [--session <id>]",
].join("\n");

const OPTIONS = {
  name: { type: "string" },
  description: { type: "string" },
  type: { type: "string" },
  body: { type: "string" },
  "body-file": { type: "string" },
  rev: { type: "string" },
  workspace: { type: "string" },
  author: { type: "string" },
  harness: { type: "string" },
  session: { type: "string" },
};

class UsageError extends Error {}

function readBody(values) {
  if (values.body !== undefined && values["body-file"] !== undefined) {
    throw new UsageError("use --body or --body-file, not both");
  }
  if (values["body-file"] === undefined) return values.body;
  return readFileSync(
    values["body-file"] === "-" ? 0 : values["body-file"],
    "utf8",
  );
}

function resolveWorkspaceDir(values, env) {
  if (values.workspace !== undefined) return resolve(values.workspace);
  const found = findWorkspace([env.CLAUDE_PROJECT_DIR, process.cwd()]);
  if (found === null) {
    throw new MemoryError(
      "no .agents/kit.json found from here upward; pass --workspace <dir>",
    );
  }
  return found;
}

function metaOf(values, env) {
  return {
    author: values.author ?? env.AGENCY_AUTHOR ?? "",
    harness: values.harness ?? env.AGENCY_HARNESS ?? "",
    session: values.session ?? env.AGENCY_SESSION ?? "",
  };
}

function fieldsOf(values) {
  return {
    name: values.name,
    description: values.description,
    type: values.type,
    body: readBody(values),
  };
}

function parseRev(text) {
  if (!/^[0-9]+$/.test(text ?? ""))
    throw new UsageError("--rev <n> is required");
  return Number(text);
}

function changesOf(values) {
  const changes = {};
  if (values.description !== undefined)
    changes.description = values.description;
  if (values.type !== undefined) changes.type = values.type;
  const body = readBody(values);
  if (body !== undefined) changes.body = body;
  if (Object.keys(changes).length === 0) {
    throw new UsageError("update needs --description, --type or a body");
  }
  return changes;
}

function runOperation(command, slug, ctx) {
  const { workspace, values, meta } = ctx;
  if (command === "add") {
    return `${addEntry(workspace, fieldsOf(values), meta).slug}\n`;
  }
  if (command === "supersede") {
    return `${supersedeEntry(workspace, slug, fieldsOf(values), meta).slug}\n`;
  }
  if (command === "update") {
    const rev = parseRev(values.rev);
    const result = updateEntry(workspace, slug, rev, changesOf(values), meta);
    return `${result.slug} rev ${result.rev}\n`;
  }
  if (command === "rebuild")
    return `rebuilt ${rebuildIndex(workspace)} entries\n`;
  return listIndex(workspace);
}

const NEEDS_SLUG = new Set(["update", "supersede"]);
const NO_SLUG = new Set(["add", "list", "rebuild"]);

export function runMemoryCommand(argv, env = process.env) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: OPTIONS,
    });
    const [command, slug, ...extra] = positionals;
    const known = NEEDS_SLUG.has(command) || NO_SLUG.has(command);
    const slugOk = NEEDS_SLUG.has(command)
      ? slug !== undefined
      : slug === undefined;
    if (!known || !slugOk || extra.length > 0)
      throw new UsageError("bad arguments");
    const workspace = resolveWorkspaceDir(values, env);
    const out = runOperation(command, slug, {
      workspace,
      values,
      meta: metaOf(values, env),
    });
    if (out !== "") process.stdout.write(out);
    return 0;
  } catch (error) {
    if (
      error instanceof UsageError ||
      error.code?.startsWith("ERR_PARSE_ARGS")
    ) {
      process.stderr.write(`${error.message}\n${usage}\n`);
      return 2;
    }
    process.stderr.write(`agency: memory: ${error.message}\n`);
    return 1;
  }
}
