import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyConditionals } from "./conditionals.mjs";
import { lookup } from "./kit.mjs";
import { renderBlock } from "./managed-block.mjs";
import { overlayNames, readPlainFile } from "../safe-path.mjs";

const OVERLAY_RULES = ".agents/overlay/rules";
const coreRuleOrder = [
  "workflow",
  "coding-standards",
  "git",
  "reply-shape",
  "memory",
];
const wholeFileToggles = {
  memory: "rules.memory.enabled",
  "reply-shape": "replyShape.enabled",
};

function listRules(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice(0, -3))
    .sort();
}

function orderCore(names) {
  const known = coreRuleOrder.filter((name) => names.includes(name));
  return [...known, ...names.filter((name) => !known.includes(name))];
}

export function ruleSources(coreDir, workspace, kit) {
  const core = orderCore(listRules(join(coreDir, "rules")))
    .filter((name) => lookup(kit, wholeFileToggles[name] ?? "") !== false)
    .map((name) => ({
      label: `core rule ${name}`,
      path: join(coreDir, "rules", `${name}.md`),
    }));
  const overlay = overlayNames(workspace, OVERLAY_RULES).map((file) => ({
    label: `overlay rule ${file.slice(0, -3)}`,
    path: join(workspace, ...OVERLAY_RULES.split("/"), file),
    owned: `${OVERLAY_RULES}/${file}`,
  }));
  return [
    { label: "AGENTS.base", path: join(coreDir, "AGENTS.base.md") },
    ...core,
    ...overlay,
  ];
}

export function compileAgentsBlock(coreDir, workspace, kit) {
  const sections = ruleSources(coreDir, workspace, kit)
    .map(({ label, path, owned }) =>
      applyConditionals(
        owned === undefined
          ? readFileSync(path, "utf8")
          : readPlainFile(workspace, owned),
        kit,
        label,
      ),
    )
    .filter((text) => text !== "");
  const block = renderBlock(sections.join("\n\n"));
  const bytes = Buffer.byteLength(block);
  const budget = kit.budget?.alwaysOnBytes;
  const ceiling = kit.budget?.hardCeilingBytes;
  if (!Number.isInteger(budget) || !Number.isInteger(ceiling)) {
    throw new Error(
      "kit.json budget.alwaysOnBytes and hardCeilingBytes must be integers",
    );
  }
  if (bytes > ceiling) {
    throw new Error(
      `AGENTS.md block is ${bytes} bytes, above the hard ceiling of ${ceiling}; refusing to write`,
    );
  }
  if (bytes > budget) {
    throw new Error(
      `AGENTS.md block is ${bytes} bytes, over the budget of ${budget}; move detail into a skill or raise budget.alwaysOnBytes (ceiling ${ceiling})`,
    );
  }
  return { block, bytes };
}
