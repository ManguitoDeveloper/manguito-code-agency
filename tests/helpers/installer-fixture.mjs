import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function makeSandbox(prefix = "mca-installer-") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  return {
    root,
    path: (...segments) => join(root, ...segments),
    mkdir(...segments) {
      mkdirSync(join(root, ...segments), { recursive: true });
      return join(root, ...segments);
    },
    write(rel, content = "") {
      const target = join(root, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
      return target;
    },
    repo(...segments) {
      mkdirSync(join(root, ...segments, ".git"), { recursive: true });
      return join(root, ...segments);
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export function writePackage(
  sandbox,
  dir,
  {
    version = "1.0.0",
    files = ["bin", "src", "payload"],
    extra = {},
    tree,
  } = {},
) {
  const defaults = {
    "bin/mca.mjs": "#!/usr/bin/env node\nconsole.log('mca');\n",
    "src/a.mjs": "export const a = 1;\n",
    "payload/core/rules/x.md": "rule\n",
    "README.md": "readme\n",
    LICENSE: "license\n",
    "tests/ignored.test.mjs": "not shipped\n",
    "node_modules/dep/index.js": "not shipped\n",
  };
  const pkg = { name: "fixture", version, files, ...extra };
  sandbox.write(`${dir}/package.json`, `${JSON.stringify(pkg, null, 2)}\n`);
  for (const [rel, content] of Object.entries({ ...defaults, ...tree })) {
    sandbox.write(`${dir}/${rel}`, content);
  }
  chmodSync(sandbox.path(dir, "bin", "mca.mjs"), 0o755);
  return sandbox.path(dir);
}
