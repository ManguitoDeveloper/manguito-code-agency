import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "../frontmatter.mjs";

const requiredKeys = ["name", "description", "tier", "effort", "tools"];

function readRoleDir(dir, source) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => {
      const label = `${source} role ${file}`;
      const { data, body, hasFrontmatter } = parseFrontmatter(
        readFileSync(join(dir, file), "utf8"),
      );
      if (!hasFrontmatter) throw new Error(`${label}: missing frontmatter`);
      const missing = requiredKeys.filter((key) => !(key in data));
      if (missing.length > 0) {
        throw new Error(`${label}: missing ${missing.join(", ")}`);
      }
      if (`${data.name}.md` !== file) {
        throw new Error(
          `${label}: name ${String(data.name)} does not match file`,
        );
      }
      if (!Array.isArray(data.tools)) {
        throw new Error(`${label}: tools must be a list`);
      }
      return {
        name: data.name,
        source,
        data: { access: "write", alwaysOn: true, ...data },
        body: body.replace(/^\n+/, "").trimEnd(),
      };
    });
}

export function loadRoles(coreDir, workspace) {
  const byName = new Map();
  const dirs = [
    [join(coreDir, "roles"), "core"],
    [join(workspace, ".agents", "overlay", "roles"), "overlay"],
  ];
  for (const [dir, source] of dirs) {
    for (const role of readRoleDir(dir, source)) byName.set(role.name, role);
  }
  return [...byName.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}
