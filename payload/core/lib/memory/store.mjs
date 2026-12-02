import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { renameRetry } from "../fs-retry.mjs";
import { withLock } from "../lock.mjs";
import {
  assertSlug,
  buildEntry,
  checkContent,
  checkDescription,
  checkFields,
  checkType,
  parseEntry,
  slugify,
} from "./entry.mjs";
import { MemoryError } from "./errors.mjs";
import { entriesNewerThanIndex, writeIndex } from "./index.mjs";
import { appendJournal } from "./journal.mjs";
import {
  entryFile,
  LOCK_STALE_MS,
  LOCK_TIMEOUT_MS,
  memoryPaths,
} from "./paths.mjs";

function locked(paths, fn) {
  mkdirSync(paths.entries, { recursive: true });
  return withLock(paths.dir, fn, {
    staleMs: LOCK_STALE_MS,
    timeoutMs: LOCK_TIMEOUT_MS,
  });
}

function nowIso() {
  return new Date().toISOString();
}

function revOf(data) {
  return Number.isInteger(data.rev) ? data.rev : 1;
}

function createEntry(paths, fields, meta, extra = {}) {
  const base = slugify(fields.name);
  if (base === "") throw new MemoryError("name has no usable characters");
  const stamp = nowIso();
  const data = {
    name: fields.name,
    description: fields.description,
    type: fields.type,
    status: "active",
    supersedes: extra.supersedes ?? null,
    created: stamp,
    updated: stamp,
    rev: 1,
    author: meta.author ?? "",
    harness: meta.harness ?? "",
    session: meta.session ?? "",
  };
  const text = buildEntry(data, fields.body);
  for (let attempt = 1; ; attempt += 1) {
    const slug = attempt === 1 ? base : `${base}-${attempt}`;
    let fd;
    try {
      fd = openSync(entryFile(paths, slug), "wx", 0o644);
    } catch (error) {
      if (error.code === "EEXIST") continue;
      throw error;
    }
    try {
      writeSync(fd, text);
    } finally {
      closeSync(fd);
    }
    return slug;
  }
}

function readEntry(paths, slug) {
  assertSlug(slug);
  let text;
  try {
    text = readFileSync(entryFile(paths, slug), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") throw new MemoryError(`no entry ${slug}`);
    throw error;
  }
  return parseEntry(text);
}

function replaceEntry(paths, slug, data, body) {
  const file = entryFile(paths, slug);
  const temp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(temp, buildEntry(data, body));
  renameRetry(temp, file);
}

function journalRecord(op, slug, rev, meta, extra = {}) {
  return {
    t: nowIso(),
    op,
    slug,
    rev,
    author: meta.author ?? "",
    harness: meta.harness ?? "",
    session: meta.session ?? "",
    ...extra,
  };
}

export function addEntry(workspace, input, meta = {}) {
  const paths = memoryPaths(workspace);
  const fields = checkFields(input);
  mkdirSync(paths.entries, { recursive: true });
  const slug = createEntry(paths, fields, meta);
  locked(paths, () => {
    writeIndex(paths);
    appendJournal(paths, journalRecord("add", slug, 1, meta));
  });
  return { slug, rev: 1 };
}

function applyChanges(data, body, changes) {
  const next = { ...data };
  if (changes.description !== undefined) {
    next.description = checkDescription(changes.description);
  }
  if (changes.type !== undefined) next.type = checkType(changes.type);
  const nextBody = changes.body ?? body;
  checkContent({
    name: String(next.name ?? ""),
    description: String(next.description ?? ""),
    body: nextBody,
  });
  return { data: next, body: nextBody };
}

export function updateEntry(workspace, slug, rev, changes, meta = {}) {
  const paths = memoryPaths(workspace);
  return locked(paths, () => {
    const { data, body } = readEntry(paths, slug);
    const current = revOf(data);
    if (current !== rev) {
      throw new MemoryError(
        `entry ${slug} is at rev ${current}, not ${rev}: re-read it and retry`,
      );
    }
    const next = applyChanges(data, body, changes);
    const updated = { ...next.data, updated: nowIso(), rev: current + 1 };
    replaceEntry(paths, slug, updated, next.body);
    writeIndex(paths);
    appendJournal(paths, journalRecord("update", slug, current + 1, meta));
    return { slug, rev: current + 1 };
  });
}

export function supersedeEntry(workspace, oldSlug, input, meta = {}) {
  const paths = memoryPaths(workspace);
  const fields = checkFields(input);
  return locked(paths, () => {
    const old = readEntry(paths, oldSlug);
    if (old.data.status === "superseded") {
      throw new MemoryError(`entry ${oldSlug} is already superseded`);
    }
    const slug = createEntry(paths, fields, meta, { supersedes: oldSlug });
    const rev = revOf(old.data) + 1;
    replaceEntry(
      paths,
      oldSlug,
      { ...old.data, status: "superseded", updated: nowIso(), rev },
      old.body,
    );
    writeIndex(paths);
    appendJournal(
      paths,
      journalRecord("supersede", slug, 1, meta, { supersedes: oldSlug }),
    );
    return { slug, rev: 1 };
  });
}

export function rebuildIndex(workspace) {
  const paths = memoryPaths(workspace);
  return locked(paths, () => writeIndex(paths));
}

export function rebuildIfStale(workspace) {
  const paths = memoryPaths(workspace);
  if (!entriesNewerThanIndex(paths)) return false;
  rebuildIndex(workspace);
  return true;
}

export function listIndex(workspace) {
  const paths = memoryPaths(workspace);
  rebuildIfStale(workspace);
  try {
    return readFileSync(paths.index, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}
