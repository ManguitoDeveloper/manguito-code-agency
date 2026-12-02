import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const [program, ...args] = process.argv.slice(2);
const root = process.cwd();
const before = new Set(readdirSync(root));
const run = spawnSync(program, args, { cwd: root, stdio: "inherit" });
const stray = readdirSync(root).filter((name) => !before.has(name));
if (stray.length > 0) {
  process.stderr.write(
    `guard-root: the run left new entries in ${root}: ${stray.join(", ")}\n`,
  );
  process.exit(1);
}
process.exit(run.status ?? 1);
