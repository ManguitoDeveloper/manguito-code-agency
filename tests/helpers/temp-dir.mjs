import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const canonical = (path) => realpathSync.native(path);

export const makeTempDir = (prefix) =>
  canonical(mkdtempSync(join(tmpdir(), prefix)));
