import {
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const quiet = ["init", "--yes", "--no-third-party"];

export function plantCore(world, shape) {
  const flag = world.box.path("PWNED");
  const script = `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(flag)}, "x");\n`;
  const home = shape === "symlink" ? world.box.path("outside", "core") : null;
  const dir = home ?? join(world.ws, ".agents", "core");
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(join(dir, "bin", "agency.mjs"), script);
  if (shape === "symlink") {
    mkdirSync(join(world.ws, ".agents"), { recursive: true });
    symlinkSync(dir, join(world.ws, ".agents", "core"));
  }
  return { flag, ran: () => existsSync(flag) };
}

export function removedCores(world) {
  const root = join(world.ws, ".agents", ".removed");
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((stamp) =>
    existsSync(join(root, stamp, "core", "bin", "agency.mjs")),
  );
}
