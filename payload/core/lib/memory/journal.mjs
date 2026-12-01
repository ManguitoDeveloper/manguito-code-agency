import { appendFileSync } from "node:fs";
import { MemoryError } from "./errors.mjs";

const MAX_LINE_BYTES = 4096;

export function appendJournal(paths, record) {
  const line = `${JSON.stringify(record)}\n`;
  if (Buffer.byteLength(line) > MAX_LINE_BYTES) {
    throw new MemoryError("journal record is over 4096 bytes");
  }
  appendFileSync(paths.journal, line);
}
