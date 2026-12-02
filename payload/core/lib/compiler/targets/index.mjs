import * as antigravity from "./antigravity.mjs";
import * as claude from "./claude.mjs";

const targets = new Map([claude, antigravity].map((t) => [t.id, t]));

export function allTargets() {
  return [...targets.values()];
}

export function enabledTargets(kit) {
  return Object.entries(kit.harnesses ?? {})
    .filter(([, harness]) => harness?.enabled === true)
    .map(([id]) => {
      const target = targets.get(id);
      if (!target) throw new Error(`no compiler target for harness ${id}`);
      return target;
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}
