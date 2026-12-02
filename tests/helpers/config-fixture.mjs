import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./mca-fixture.mjs";

const fixtures = join(repoRoot, "tests", "installer", "fixtures");

export const quiet = ["init", "--yes", "--no-third-party"];

export function fixtureText(name) {
  return readFileSync(join(fixtures, name), "utf8");
}

export function fixtureJson(name) {
  return JSON.parse(fixtureText(name));
}

const KIT_SCRIPT = ".agents/core/bin/agency.mjs";

function isKitHook(hook) {
  const shellForm =
    typeof hook.command === "string" &&
    hook.command.includes(`${KIT_SCRIPT}" hook`);
  return shellForm || hook.args?.[0]?.endsWith(KIT_SCRIPT) === true;
}

export function kitHooks(settings, event) {
  return (settings.hooks?.[event] ?? [])
    .flatMap((group) => group.hooks)
    .filter(isKitHook);
}

export function editJson(world, rel, change) {
  const value = world.json(rel);
  change(value);
  world.box.write(`ws/${rel}`, `${JSON.stringify(value, null, 2)}\n`);
}
