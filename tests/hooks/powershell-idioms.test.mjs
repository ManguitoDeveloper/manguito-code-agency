import { after, test } from "node:test";
import assert from "node:assert/strict";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";
import { splitPowerShell } from "../../payload/core/lib/hooks/powershell.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
const { powershell, shell } = guardDriver(world);

const quoting = [
  ["a colon value in quotes", `Set-Content -Path:'${ws}/.agents/kit.json' x`],
  [
    "a colon value in double quotes",
    `Set-Content -Path:"${ws}/.agents/kit.json" x`,
  ],
  [
    "a recursive delete with a quoted colon value",
    `Remove-Item -Recurse -Path:'${ws}' -Force`,
  ],
  ["a redirect target in quotes", `echo x >'${ws}/.agents/kit.json'`],
];

for (const [name, command] of quoting) {
  test(`a quote inside a word does not hide it: ${name}`, () => {
    assert.equal(powershell(command, ws), "deny");
  });
}

const pipelines = [
  [
    "Remove-Item with no path",
    `Get-ChildItem ${ws} -Force | Remove-Item -Recurse -Force`,
    "ask",
  ],
  [
    "Set-Content with no path",
    `Get-Item ${ws}/.agents/kit.json | Set-Content -Value '{}'`,
    "ask",
  ],
  [
    "Clear-Content with no path",
    `Get-Item ${ws}/.claude/settings.json | Clear-Content`,
    "ask",
  ],
  ["Out-File with a path", `'x' | Out-File ${ws}/.agents/kit.json`, "deny"],
  ["Out-File with a harmless path", "'x' | Out-File notes.txt", "pass"],
  ["Select-Object after a pipe", "Get-Item x | Select-Object Name", "pass"],
  [
    "a web call with no output file",
    "'x' | Invoke-WebRequest https://example.invalid",
    "pass",
  ],
];

const providers = [
  [
    "a FileSystem provider path",
    `Set-Content -Path 'FileSystem::${ws}/.agents/kit.json' -Value x`,
    "ask",
  ],
  [
    "a qualified provider path",
    `Set-Content -Path 'Microsoft.PowerShell.Core\\FileSystem::${ws}/.agents/kit.json' -Value x`,
    "ask",
  ],
  ["a provider delete", `Remove-Item -Recurse 'FileSystem::${ws}'`, "ask"],
  [
    "a new drive",
    `New-PSDrive -Name K -PSProvider FileSystem -Root ${ws}/.agents; Set-Content K:/kit.json x`,
    "ask",
  ],
  ["the ndr alias", "ndr K FileSystem /tmp", "ask"],
  ["the Env drive", "Set-Content Env:/X y", "ask"],
  ["the HKLM drive", "Remove-Item -Recurse HKLM:/Software/x", "ask"],
];

const dashes = [
  ["an en dash", `Remove-Item \u2013Recurse ${ws}`],
  ["an em dash", `Remove-Item \u2014Recurse ${ws}`],
  ["a horizontal bar", `Remove-Item \u2015Recurse ${ws}`],
  [
    "a dash on the path flag",
    `Set-Content \u2013Path ${ws}/.agents/kit.json x`,
  ],
];

const wildcards = [
  ["a question mark and star", `Remove-Item -Recurse ${ws}/?*`, "deny"],
  ["a character class", `Remove-Item -Recurse ${ws}/[.a-z]*`, "deny"],
  [
    "a star in the folder name",
    `Remove-Item -Recurse ${ws.slice(0, -2)}*`,
    "deny",
  ],
  ["a double star", `Remove-Item -Recurse ${ws}/**`, "deny"],
  ["a star over kit files", `Remove-Item ${ws}/.agents/ki*.json`, "deny"],
  ["a write over kit files", `Set-Content ${ws}/.agents/ki*.json x`, "deny"],
  [
    "a star inside a repository subfolder",
    `Remove-Item -Recurse ${ws}/alpha/src/*.js`,
    "pass",
  ],
];

const callOperators = [
  ["an ampersand and a paren", `& (gcm ri) -r ${ws}`],
  ["an ampersand glued to a paren", `&(gcm ri) -r ${ws}`],
  ["a dot and a paren", `. (gcm Set-Content) ${ws}/.agents/kit.json x`],
  ["a dot glued to a paren", `.(gcm Set-Content) ${ws}/.agents/kit.json x`],
];

const itemForms = [
  [
    "New-Item Name joins Path",
    `New-Item -Path ${ws}/.agents -Name kit.json -ItemType File -Value '{}' -Force`,
    "deny",
  ],
  [
    "New-Item Name with the short flag",
    `ni -Path ${ws}/.agents -n kit.json -Force`,
    "deny",
  ],
  ["New-Item Name alone", `New-Item -Name .mcp.json -ItemType File`, "deny"],
  [
    "New-Item Name in a free folder",
    `New-Item -Path ${ws}/alpha/src -Name a.txt`,
    "pass",
  ],
  [
    "Rename-Item NewName next to the source",
    `Rename-Item ${ws}/.claude/x.json -NewName settings.local.json`,
    "deny",
  ],
  [
    "Rename-Item positional new name",
    `ren ${ws}/.agents/x.json kit.json`,
    "deny",
  ],
  [
    "Rename-Item in a free folder",
    `Rename-Item ${ws}/alpha/src/a.txt -NewName b.txt`,
    "pass",
  ],
  [
    "Expand-Archive into a kit folder",
    `Expand-Archive x.zip -DestinationPath ${ws}/.agents -Force`,
    "deny",
  ],
  [
    "Expand-Archive into core",
    `Expand-Archive x.zip ${ws}/.agents/core`,
    "deny",
  ],
  [
    "Expand-Archive into a free folder",
    `Expand-Archive x.zip -DestinationPath ${ws}/alpha/src`,
    "pass",
  ],
  [
    "Set-Item on a kit file",
    `Set-Item -Path ${ws}/.agents/kit.json -Value x`,
    "deny",
  ],
];

const launchers = [
  ["cmd rd", `cmd /c rd /s /q ${ws}`, "deny"],
  [
    "cmd.exe with a redirect",
    `cmd.exe /c "echo {} > ${ws}/.agents/kit.json"`,
    "deny",
  ],
  ["cmd del", `cmd /c del ${ws}/.agents/kit.json`, "deny"],
  [
    "cmd erase on kit settings",
    `cmd /c erase ${ws}/.claude/settings.json`,
    "deny",
  ],
  ["cmd rmdir on a kit folder", `cmd /c rmdir /s /q ${ws}/.agents`, "deny"],
  ["cmd move of a kit folder", `cmd /c move ${ws}/.claude ${ws}/old`, "deny"],
  [
    "cmd ren into a kit file",
    `cmd /c ren ${ws}/.agents/x.json kit.json`,
    "deny",
  ],
  ["cmd copy over a kit file", `cmd /c copy x ${ws}/.agents/kit.json`, "deny"],
  [
    "cmd chained after a harmless command",
    `cmd /c "dir & rd /s /q ${ws}"`,
    "deny",
  ],
  ["cmd with a variable path", "cmd /c rd /s /q %TEMP%\\x", "ask"],
  ["cmd for loop", "cmd /c for %i in (a) do rd %i", "ask"],
  ["cmd that starts powershell", "cmd /c powershell -c x", "ask"],
  ["cmd with an escape", "cmd /c r^d /s x", "ask"],
  ["cmd dir", "cmd /c dir", "pass"],
  ["cmd without a command", "cmd", "pass"],
  ["Start-Process", "Start-Process pwsh -ArgumentList x", "ask"],
  ["the saps alias", "saps cmd", "ask"],
  ["the start alias", "start notepad", "ask"],
  [
    "powershell positional script",
    `powershell "Remove-Item -Recurse ${ws}"`,
    "deny",
  ],
  [
    "pwsh positional script with flags",
    `pwsh -NoProfile -ExecutionPolicy Bypass "Remove-Item -Recurse ${ws}"`,
    "deny",
  ],
  [
    "powershell.exe slash command",
    `powershell.exe /c "Remove-Item -Recurse ${ws}"`,
    "deny",
  ],
  ["pwsh harmless script", `pwsh -NoProfile "Get-Date"`, "pass"],
  ["pwsh -File", "pwsh -File x.ps1", "ask"],
  ["pwsh -f", "pwsh -f x.ps1", "ask"],
  ["pwsh -CommandWithArgs", "pwsh -CommandWithArgs 'x' y", "ask"],
  [
    "Invoke-WebRequest OutFile",
    `Invoke-WebRequest https://example.invalid/k -OutFile ${ws}/.agents/kit.json`,
    "deny",
  ],
  [
    "iwr alias",
    `iwr https://example.invalid/k -OutFile ${ws}/.claude/settings.json`,
    "deny",
  ],
  ["irm prefix", `irm https://example.invalid/k -outf ${ws}/.mcp.json`, "deny"],
  [
    "iwr colon form",
    `iwr https://example.invalid/k -OutFile:${ws}/.mcp.json`,
    "deny",
  ],
  [
    "iwr to a free file",
    "iwr https://example.invalid/k -OutFile notes.txt",
    "pass",
  ],
  ["iwr without a file", "iwr https://example.invalid/k", "pass"],
  [
    "a delete whose only value is taken by -Include",
    `Remove-Item -Include ${ws} -Recurse`,
    "ask",
  ],
  [
    "a delete with a path after -Include",
    `Remove-Item -Include x ${ws}/free`,
    "pass",
  ],
  [
    "a static write",
    `[IO.File]::WriteAllText('${ws}/.agents/kit.json','{}')`,
    "ask",
  ],
  ["a static delete", `[IO.Directory]::Delete('${ws}', $true)`, "ask"],
  ["a static call after a variable", "$x = [Math]::Max(1, 2)", "ask"],
];

const rows = [
  ...pipelines,
  ...providers,
  ...dashes.map(([name, command]) => [name, command, "deny"]),
  ...wildcards,
  ...callOperators.map(([name, command]) => [name, command, "ask"]),
  ...itemForms,
  ...launchers,
];

for (const [name, command, expected] of rows) {
  test(`powershell idiom: ${name}`, () => {
    assert.equal(powershell(command, ws), expected, command);
  });
}

const bashToPowerShell = [
  ["positional script", `pwsh "Remove-Item -Recurse ${ws}"`, "deny"],
  [
    "positional script after flags",
    `pwsh -NoProfile -ExecutionPolicy Bypass "Remove-Item -Recurse ${ws}"`,
    "deny",
  ],
  ["slash command", `powershell.exe /c "Remove-Item -Recurse ${ws}"`, "deny"],
  ["-Command", "pwsh -c 'rm -r ~'", "deny"],
  ["-File", "pwsh -File x.ps1", "ask"],
  ["-f", "pwsh -f x.ps1", "ask"],
  ["-CommandWithArgs", "pwsh -CommandWithArgs 'x' y", "ask"],
  ["-cwa", "pwsh -cwa x y", "ask"],
  ["-EncodedCommand", "pwsh -ec AAAA", "ask"],
  ["a harmless script", `pwsh -NoProfile "Get-Date"`, "pass"],
];

for (const [name, command, expected] of bashToPowerShell) {
  test(`bash to powershell: ${name}`, () => {
    assert.equal(shell(command, ws), expected, command);
  });
}

const wordTable = [
  [
    "a quote that opens a token",
    "a 'b c'",
    [
      ["a", false],
      ["b c", true],
    ],
  ],
  [
    "a quote in the middle",
    "a -Path:'b c'",
    [
      ["a", false],
      ["-Path:b c", false],
    ],
  ],
  [
    "a double quote in the middle",
    'a -Path:"b"',
    [
      ["a", false],
      ["-Path:b", false],
    ],
  ],
  [
    "a quote that closes a token",
    "a x'y'",
    [
      ["a", false],
      ["xy", false],
    ],
  ],
  [
    "an en dash flag",
    "a \u2013Path",
    [
      ["a", false],
      ["-Path", false],
    ],
  ],
  [
    "a quoted en dash",
    "a '\u2013Path'",
    [
      ["a", false],
      ["\u2013Path", true],
    ],
  ],
];

for (const [name, command, expected] of wordTable) {
  test(`powershell words: ${name}`, () => {
    const words = splitPowerShell(command).segments.flatMap(
      (segment) => segment.words,
    );
    assert.deepEqual(
      words.map((word) => [word.text, word.quoted]),
      expected,
    );
  });
}
