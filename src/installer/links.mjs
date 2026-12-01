import {
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
} from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { isInside } from "./confine.mjs";
import { byName, sha256 } from "./manifest.mjs";

export function listTree(root) {
  const found = [];
  const visit = (relativeDir) => {
    const entries = readdirSync(join(root, relativeDir), {
      withFileTypes: true,
    }).sort((a, b) => byName(a.name, b.name));
    for (const entry of entries) {
      const rel = posix.join(relativeDir, entry.name);
      const abs = join(root, rel);
      let stat;
      try {
        stat = statSync(abs);
      } catch {
        continue;
      }
      if (stat.isDirectory()) visit(rel);
      else if (stat.isFile()) found.push({ rel, abs, mode: stat.mode });
    }
  };
  visit("");
  return found;
}

export function treeHash(root) {
  const lines = listTree(root).map(
    (file) => `${file.rel}\0${sha256(readFileSync(file.abs))}\n`,
  );
  return sha256(lines.join(""));
}

export function copyTree(confinement, sourceAbs, destRel) {
  for (const file of listTree(sourceAbs)) {
    confinement.writeFile(
      posix.join(destRel, file.rel),
      readFileSync(file.abs),
      {
        mode: (file.mode & 0o111) !== 0 ? 0o755 : 0o644,
      },
    );
  }
}

export function linkTarget(linkAbs, targetAbs) {
  return relative(dirname(linkAbs), targetAbs);
}

export function classifyLink({ abs, expected, engineRoot, entry }) {
  let stat;
  try {
    stat = lstatSync(abs);
  } catch (error) {
    if (error.code === "ENOENT") return { state: "absent" };
    throw error;
  }
  if (stat.isSymbolicLink()) {
    const target = readlinkSync(abs);
    if (target === expected) return { state: "ok", target };
    const ours =
      entry?.mode === "linked" ||
      isInside(resolve(dirname(abs), target), engineRoot);
    return { state: ours ? "stale" : "foreign", target };
  }
  if (entry?.mode === "copied") {
    return {
      state: treeHash(abs) === entry.sha256 ? "copy-clean" : "copy-edited",
    };
  }
  return { state: "foreign" };
}

export function listSkillNames(payloadRoot) {
  try {
    return readdirSync(join(payloadRoot, "skills"), { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && entry.name.startsWith("agency-"),
      )
      .map((entry) => entry.name)
      .sort(byName);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export function linkSpecs({ workspace, engineRoot, skillNames, kit, copy }) {
  const globalCopy = copy === true || kit.links?.mode === "copy";
  const copyFor = kit.links?.copyFor ?? [];
  const agentsCopy = globalCopy || copyFor.includes("antigravity");
  const claudeCopy = globalCopy || copyFor.includes("claude");
  const payload = join(engineRoot, "current", "payload");
  const specs = [
    {
      rel: ".agents/core",
      target: join(payload, "core"),
      copy: agentsCopy,
    },
  ];
  for (const name of skillNames) {
    specs.push({
      rel: `.agents/skills/${name}`,
      target: join(payload, "skills", name),
      copy: agentsCopy,
    });
  }
  if (kit.harnesses?.claude?.enabled === true) {
    for (const name of skillNames) {
      specs.push({
        rel: `.claude/skills/${name}`,
        target: join(workspace, ".agents", "skills", name),
        copy: claudeCopy,
        needs: `.agents/skills/${name}`,
      });
    }
  }
  return specs;
}

export function inspectSpecs(specs, { workspace, engineRoot, manifest }) {
  return specs.map((spec) => {
    const abs = join(workspace, spec.rel);
    const expected = linkTarget(abs, spec.target);
    const found = classifyLink({
      abs,
      expected,
      engineRoot,
      entry: manifest.get(spec.rel),
    });
    return { ...spec, abs, expected, ...found };
  });
}
