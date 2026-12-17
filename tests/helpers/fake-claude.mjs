import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function fakeClaude(box, output, folder = "fake-bin") {
  const dir = box.mkdir(folder);
  const script = join(dir, "claude");
  writeFileSync(script, `#!/bin/sh\necho "${output}"\n`);
  chmodSync(script, 0o755);
  return dir;
}
