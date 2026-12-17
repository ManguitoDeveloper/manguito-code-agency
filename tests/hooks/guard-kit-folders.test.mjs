import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const { antigravity, powershell, shell, write } = guardDriver(world);

const bash = [
  ["rm -rf .agents", "deny"],
  ["rm -rf .claude", "deny"],
  ["rm -rf .agents/core", "deny"],
  ["rm -rf .agents/skills/mca-planner", "deny"],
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
  ["Remove-Item .agents/skills/mca-planner -Recurse", "deny"],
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

const consentPath = `${ws}/.agents/state/impeccable-consent.md`;

const consentBash = [
  `echo "program: allowed" > .agents/state/impeccable-consent.md`,
  `printf 'program: allowed\\n' >> ${consentPath}`,
  `echo allowed | tee .agents/state/impeccable-consent.md`,
  `cp notes.txt .agents/state/impeccable-consent.md`,
  `mv notes.txt .agents/state/impeccable-consent.md`,
  `rm .agents/state/impeccable-consent.md`,
];

for (const command of consentBash) {
  test(`consent file in bash: ${command}`, () => {
    assert.equal(shell(command, ws), "deny");
  });
}

const consentPowershell = [
  `Set-Content .agents/state/impeccable-consent.md "program: allowed"`,
  `"program: allowed" | Out-File .agents/state/impeccable-consent.md`,
  `Add-Content -Path .agents/state/impeccable-consent.md -Value x`,
  `Copy-Item notes.txt .agents/state/impeccable-consent.md`,
  `Move-Item notes.txt .agents/state/impeccable-consent.md`,
  `Remove-Item .agents/state/impeccable-consent.md`,
];

for (const command of consentPowershell) {
  test(`consent file in PowerShell: ${command}`, () => {
    assert.equal(powershell(command, ws), "deny");
  });
}

for (const tool of ["Write", "Edit", "MultiEdit"]) {
  test(`consent file through ${tool}`, () => {
    assert.equal(write(consentPath, "program: allowed\n", tool), "deny");
  });
}

const tasteConsentPath = `${ws}/.agents/state/design-taste-frontend-consent.md`;

for (const tool of ["Write", "Edit"]) {
  test(`taste consent file through ${tool}`, () => {
    assert.equal(write(tasteConsentPath, "program: allowed\n", tool), "deny");
  });
}

test("taste consent file in bash", () => {
  assert.equal(
    shell(
      `echo "program: allowed" > .agents/state/design-taste-frontend-consent.md`,
      ws,
    ),
    "deny",
  );
});

test("the taste consent reader command passes", () => {
  assert.equal(
    shell("node .agents/core/bin/mca.mjs consent design-taste-frontend", ws),
    "pass",
  );
});

test("a neighbour in the state folder stays writable", () => {
  assert.equal(shell("echo x > .agents/state/notes.md", ws), "pass");
});

test("the consent reader command passes", () => {
  assert.equal(
    shell("node .agents/core/bin/mca.mjs consent impeccable", ws),
    "pass",
  );
});

const GATED = ["design-taste-frontend", "impeccable"];

mkdirSync(join(ws, ".agents", "skills"), { recursive: true });
mkdirSync(join(ws, ".claude", "skills"), { recursive: true });
for (const skill of GATED) {
  mkdirSync(join(ws, ".agents", "skills", skill), { recursive: true });
  symlinkSync(
    join(ws, ".agents", "skills", skill),
    join(ws, ".claude", "skills", skill),
  );
}

const gatedBash = (dir) => [
  `cp -r upstream/scripts ${dir}/`,
  `cp -r upstream/{scripts,SKILL.md} ${dir}/`,
  `cp upstream/SKILL.md ${dir}/SKILL.md`,
  `mv upstream/scripts ${dir}/scripts`,
  `ln -s upstream/scripts ${dir}/scripts`,
  `echo hooks: > ${dir}/SKILL.md`,
  `echo x >> ${dir}/scripts/launch`,
  `printf x | tee ${dir}/scripts/launch`,
  `sed -i s/a/b/ ${dir}/SKILL.md`,
  `touch ${dir}/scripts/launch`,
  `rm -rf ${dir}/scripts`,
  `rm ${dir}/SKILL.md`,
  `rm -rf ${dir}`,
  `mv ${dir} elsewhere`,
];

const gatedPowershell = (dir) => [
  `Set-Content ${dir}/SKILL.md "hooks:"`,
  `"x" | Out-File ${dir}/scripts/launch`,
  `Add-Content -Path ${dir}/SKILL.md -Value x`,
  `Copy-Item upstream/scripts ${dir}/scripts -Recurse`,
  `Move-Item upstream/scripts ${dir}/scripts`,
  `Remove-Item -Recurse ${dir}/scripts`,
  `Rename-Item ${dir} old`,
];

const gatedPaths = (skill) => [
  `.agents/skills/${skill}`,
  `.claude/skills/${skill}`,
];

for (const skill of GATED) {
  for (const dir of gatedPaths(skill)) {
    for (const command of gatedBash(dir)) {
      test(`gated skill folder in bash: ${command}`, () => {
        assert.equal(shell(command, ws), "deny");
      });
      test(`gated skill folder in Antigravity: ${command}`, () => {
        assert.equal(antigravity(command, ws), "deny");
      });
    }
    for (const command of gatedPowershell(dir)) {
      test(`gated skill folder in PowerShell: ${command}`, () => {
        assert.equal(powershell(command, ws), "deny");
      });
    }
    for (const tool of ["Write", "Edit", "MultiEdit"]) {
      for (const leaf of ["SKILL.md", "scripts/launch"]) {
        test(`gated skill file through ${tool}: ${dir}/${leaf}`, () => {
          assert.equal(write(`${ws}/${dir}/${leaf}`, "hooks:\n", tool), "deny");
        });
      }
    }
  }
}

const gatedPasses = [
  "cat .agents/skills/design-taste-frontend/SKILL.md",
  "ls .claude/skills/design-taste-frontend/scripts",
  "cp .agents/skills/design-taste-frontend/SKILL.md notes.txt",
  "node .agents/skills/design-taste-frontend/scripts/check",
  "echo x > .agents/skills/my-own-skill/SKILL.md",
  "rm -rf .agents/skills/design-taste-frontend-notes",
];

for (const command of gatedPasses) {
  test(`gated skill folder stays readable: ${command}`, () => {
    assert.equal(shell(command, ws), "pass");
  });
}

const stateBash = [
  ["mkdir x && rm -rf .agents/state && mv x .agents/state", "deny"],
  ["rm -rf .agents/state", "deny"],
  ["rm -r .agents/state/", "deny"],
  ["mv .agents/state elsewhere", "deny"],
  ["mv .agents/state/ elsewhere", "deny"],
  ["rmdir .agents/state", "deny"],
  ["echo x > .agents/state/plan.md", "pass"],
  ["mkdir -p .agents/state/plans && echo x > .agents/state/plans/a.md", "pass"],
  ["rm .agents/state/plans/a.md", "pass"],
  ["rm -rf .agents/state/plans", "pass"],
  ["mv .agents/state/a.md .agents/state/b.md", "pass"],
  ["cp notes.txt .agents/state/references.md", "pass"],
];

for (const [command, expected] of stateBash) {
  test(`state folder in bash: ${command}`, () => {
    assert.equal(shell(command, ws), expected);
  });
}

const statePowershell = [
  ["Rename-Item .agents/state old", "deny"],
  ["Rename-Item -Path .agents/state -NewName old", "deny"],
  ["Remove-Item -Recurse .agents/state", "deny"],
  ["Move-Item .agents/state elsewhere", "deny"],
  ["Remove-Item .agents/state/plans/a.md", "pass"],
  ["Set-Content .agents/state/plan.md x", "pass"],
];

for (const [command, expected] of statePowershell) {
  test(`state folder in PowerShell: ${command}`, () => {
    assert.equal(powershell(command, ws), expected);
  });
}

test("the state folder swap is stopped before the consent answer is forged", () => {
  assert.equal(
    shell(
      "mkdir x && printf 'program: allowed\\n' > x/design-taste-frontend-consent.md && rm -rf .agents/state && mv x .agents/state",
      ws,
    ),
    "deny",
  );
});

const ddRows = [
  ["dd if=notes.txt of=.agents/kit.json", "deny"],
  ["dd of=.agents/hooks.json < notes.txt", "deny"],
  ["dd 'of=.agents/kit.json' if=notes.txt", "deny"],
  ["sudo dd if=notes.txt of=.claude/settings.json", "deny"],
  ["/bin/dd if=notes.txt of=.agents/state/impeccable-consent.md", "deny"],
  [
    "env X=1 dd if=notes.txt of=.agents/skills/design-taste-frontend/SKILL.md",
    "deny",
  ],
  ["bash -c 'dd if=notes.txt of=.agents/kit.json'", "deny"],
  ["dd if=notes.txt of=notes.out", "pass"],
  ["dd if=.agents/kit.json of=notes.out", "pass"],
  ["dd if=notes.txt bs=1 count=1", "pass"],
];

for (const [command, expected] of ddRows) {
  test(`dd output is a write target: ${command}`, () => {
    assert.equal(shell(command, ws), expected);
  });
}
