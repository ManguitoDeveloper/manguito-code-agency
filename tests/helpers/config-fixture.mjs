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

export function kitCommands(settings, event, marker) {
  return (settings.hooks?.[event] ?? [])
    .flatMap((group) => group.hooks)
    .map((hook) => hook.command)
    .filter((command) => command.includes(marker));
}

export function editJson(world, rel, change) {
  const value = world.json(rel);
  change(value);
  world.box.write(`ws/${rel}`, `${JSON.stringify(value, null, 2)}\n`);
}
