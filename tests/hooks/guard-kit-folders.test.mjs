import { after, test } from "node:test";
import assert from "node:assert/strict";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const { powershell, shell } = guardDriver(world);

const bash = [
  ["rm -rf .agents", "deny"],
  ["rm -rf .claude", "deny"],
  ["rm -rf .agents/core", "deny"],
  ["rm -rf .agents/skills/agency-planner", "deny"],
  ["rm -rf .agents/skills", "deny"],
  ["rm -r .agents/.backup", "deny"],
  ["rmdir .agents", "deny"],
  ["unlink .agents/core", "deny"],
  ["mv .agents elsewhere", "deny"],
  ["mv .claude .claude-old", "deny"],
  ["mv .agents/core elsewhere", "deny"],
  ["mv -f .claude/settings.json elsewhere", "deny"],
  ["rm -rf .agents/*", "deny"],
  ["mv .agents/sk* elsewhere", "deny"],
  ["mv . ../moved", "deny"],
  ["mv notes.txt .agents", "pass"],
  ["rm -rf .agents/skills/my-own-skill", "pass"],
  ["rm -rf .claude/agents", "pass"],
  ["mv .claude/agents/a.md .claude/agents/b.md", "pass"],
  ["rm -rf alpha/dist", "pass"],
];

for (const [command, expected] of bash) {
  test(`kit folders in bash: ${command}`, () => {
    assert.equal(shell(command, ws), expected);
  });
}

const powershellRows = [
  ["Remove-Item -Recurse .agents", "deny"],
  ["Remove-Item -Recurse .agents/core", "deny"],
  ["Remove-Item -Recurse -Force .claude", "deny"],
  ["Remove-Item .agents/skills/agency-planner -Recurse", "deny"],
  ["Remove-Item -Recurse .agents/*", "deny"],
  ["Move-Item .agents x", "deny"],
  ["Move-Item -Path .claude -Destination x", "deny"],
  ["Move-Item .claude -Destination:x", "deny"],
  ["Rename-Item .claude old", "deny"],
  ["Rename-Item -Path .agents -NewName old", "deny"],
  ["ren .agents old", "deny"],
  ["mi .agents x", "deny"],
  ["Remove-Item -Recurse .agents/skills/my-own-skill", "pass"],
  ["Rename-Item .claude/agents/a.md -NewName b.md", "pass"],
  ["Move-Item notes.txt .agents", "pass"],
  ["Remove-Item -Recurse alpha/dist", "pass"],
];

for (const [command, expected] of powershellRows) {
  test(`kit folders in PowerShell: ${command}`, () => {
    assert.equal(powershell(command, ws), expected);
  });
}
