import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "../frontmatter.mjs";
import { overlayNames, readPlainFile } from "../safe-path.mjs";

const OVERLAY_ROLES = ".agents/overlay/roles";
const requiredKeys = ["name", "description", "tier", "effort", "tools"];

function coreSource(dir) {
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => file.endsWith(".md"))
        .sort()
    : [];
  return {
    source: "core",
    names,
    read: (file) => readFileSync(join(dir, file), "utf8"),
  };
}

function overlaySource(workspace) {
  return {
    source: "overlay",
    names: overlayNames(workspace, OVERLAY_ROLES),
    read: (file) => readPlainFile(workspace, `${OVERLAY_ROLES}/${file}`),
  };
}

function readRoleDir({ source, names, read }) {
  return names.map((file) => {
    const label = `${source} role ${file}`;
    const { data, body, hasFrontmatter } = parseFrontmatter(read(file));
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
  const sources = [
    coreSource(join(coreDir, "roles")),
    overlaySource(workspace),
  ];
  for (const entry of sources) {
    for (const role of readRoleDir(entry)) byName.set(role.name, role);
  }
  return [...byName.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}
