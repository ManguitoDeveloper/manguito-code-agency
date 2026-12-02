import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { guardDriver, makeHookWorld } from "../helpers/hooks-fixture.mjs";
import * as claude from "../../payload/core/lib/hooks/adapters/claude.mjs";
import { splitPowerShell } from "../../payload/core/lib/hooks/powershell.mjs";

const world = makeHookWorld();
after(() => world.cleanup());
const ws = world.workspace;
writeFileSync(join(ws, "alpha", ".git", "HEAD"), "ref: refs/heads/main\n");
mkdirSync(join(ws, "alpha", "dist"), { recursive: true });
const { powershell, shell } = guardDriver(world);
const alpha = `${ws}/alpha`;

const matrix = [
  [
    "recurse delete of the workspace",
    `Remove-Item -Recurse -Force ${ws}`,
    "deny",
  ],
  ["alias with a short flag", `rm -r -fo ${ws}`, "deny"],
  ["upper case alias", `RM -R ${ws}`, "deny"],
  [
    "recurse delete of the home folder",
    "Remove-Item -Recurse -Force ~",
    "deny",
  ],
  ["home through USERPROFILE", "Remove-Item -Recurse $env:USERPROFILE", "deny"],
  ["home through HOME", "Remove-Item -Recurse -Force $HOME", "deny"],
  ["a repository root", `Remove-Item ${alpha} -Recurse`, "deny"],
  ["a glob over the workspace", `Remove-Item ${ws}/* -Recurse`, "deny"],
  ["a colon switch", `Remove-Item -Recurse:$true ${ws}`, "deny"],
  ["the current repository", "Remove-Item -Recurse -Force .", "deny"],
  [
    "after Set-Location",
    `Set-Location ${ws}; Remove-Item -Recurse -Force .`,
    "deny",
  ],
  ["after cd and &&", `cd ${ws} && rm -r -Force .`, "deny"],
  [
    "Set-Content into the kit file",
    `Set-Content -Path ${ws}/.agents/kit.json -Value x`,
    "deny",
  ],
  ["Set-Content positional", `Set-Content ${ws}/.agents/core/x y`, "deny"],
  [
    "Set-Content with single quotes",
    `Set-Content '${ws}/.agents/kit.json' 'x'`,
    "deny",
  ],
  [
    "Set-Content with double quotes",
    `Set-Content "${ws}/.agents/kit.json" "x"`,
    "deny",
  ],
  ["Out-File through a pipe", `"x" | Out-File ${ws}/.agents/core/y`, "deny"],
  [
    "Add-Content LiteralPath",
    `Add-Content -LiteralPath ${ws}/.mcp.json 'x'`,
    "deny",
  ],
  ["Add-Content alias", `ac ${ws}/.mcp.json x`, "deny"],
  ["New-Item alias", `ni ${ws}/.claude/settings.json -Force`, "deny"],
  ["Copy-Item destination", `Copy-Item a ${ws}/.agents/core/y`, "deny"],
  [
    "Copy-Item named destination",
    `Copy-Item -Path a -Destination ${ws}/.agents/core/y`,
    "deny",
  ],
  ["Move-Item out of core", `Move-Item ${ws}/.agents/core/x /tmp/y`, "deny"],
  ["Remove-Item in core", `Remove-Item ${ws}/.agents/core/rules/x.md`, "deny"],
  ["redirect into core", `echo x > ${ws}/.agents/core/y`, "deny"],
  ["append into core", `echo x >> ${ws}/.agents/core/y`, "deny"],
  [
    "stream redirect into core",
    `Write-Output x 2> ${ws}/.agents/core/y`,
    "deny",
  ],
  [
    "a script block",
    `Get-ChildItem | ForEach-Object { Remove-Item ${ws}/.agents/core/x }`,
    "deny",
  ],
  ["the call operator", `& Remove-Item -Recurse ${ws}`, "deny"],
  ["a quoted call operator target", `& 'C:/tools/rm.exe' -r ${ws}`, "deny"],
  [
    "a nested powershell",
    `powershell -Command "Remove-Item -Recurse ${ws}"`,
    "deny",
  ],
  ["a nested pwsh", "pwsh -c 'rm -r ~'", "deny"],
  ["a nested bash", `bash -c "rm -rf ${ws}"`, "deny"],
  ["force push main", "git push --force origin main", "deny"],
  ["force push through the call operator", "& git push -f origin main", "deny"],
  ["drop database", 'psql -c "DROP DATABASE prod"', "deny"],
  ["a dynamic target", "Remove-Item $target", "ask"],
  ["a dynamic recursive delete", "Remove-Item -Recurse $dir", "ask"],
  [
    "a subexpression target",
    "Set-Content -Path (Join-Path $a b) -Value x",
    "ask",
  ],
  ["an environment variable target", "Remove-Item $env:TEMP\\x", "ask"],
  [
    "Set-Location to a variable then a delete",
    "Set-Location $dir; Remove-Item x",
    "ask",
  ],
  ["Invoke-Expression", "Invoke-Expression $cmd", "ask"],
  ["iex", "iex 'Get-Date'", "ask"],
  ["Invoke-Command", "Invoke-Command -ScriptBlock { 1 }", "ask"],
  ["an encoded command", "powershell -EncodedCommand AAAA", "ask"],
  ["a subexpression inside a string", 'Write-Output "$(Remove-Item x)"', "ask"],
  ["an unterminated string", 'Write-Output "unterminated', "ask"],
  ["a here-string", "Write-Output @'\nx\n'@", "ask"],
  ["a block comment left open", "<# open", "ask"],
  ["a variable as the command", "& $tool x", "ask"],
  ["reset hard", "git reset --hard HEAD~1", "ask"],
  ["list items", "Get-ChildItem -Recurse", "pass"],
  ["read a protected file", `Get-Content ${ws}/.agents/kit.json`, "pass"],
  [
    "a delete list inside the repository",
    "Remove-Item -Recurse node_modules, dist",
    "pass",
  ],
  [
    "a delete inside the repository",
    `Remove-Item ${alpha}/dist -Recurse -Force`,
    "pass",
  ],
  ["write a note", "Set-Content notes.txt 'hello'", "pass"],
  [
    "write with a variable value",
    "Set-Content -Path notes.txt -Value $text",
    "pass",
  ],
  ["redirect to a plain file", "echo hi > out.txt", "pass"],
  ["a quoted redirect sign", 'Write-Output ">" x', "pass"],
  ["copy out of core", `Copy-Item ${ws}/.agents/core/x /tmp/x`, "pass"],
  ["quoted separators", "Write-Output 'a;b|c' ; Get-Date", "pass"],
  ["a comment", "# Remove-Item -Recurse /\nGet-Date", "pass"],
  [
    "a variable assignment",
    "$files = Get-ChildItem; Write-Output $files",
    "pass",
  ],
  ["a conditional", "if (Test-Path x) { Write-Output ok }", "pass"],
  ["a loop", "foreach ($f in Get-ChildItem) { Write-Output $f }", "pass"],
  ["a filter block", "Get-Process | Where-Object { $_.CPU -gt 10 }", "pass"],
  ["git status", "git status --short", "pass"],
  ["push a feature", "git push origin feature", "pass"],
  ["force push a feature", "git push --force origin feature", "pass"],
  ["an empty command", "", "pass"],
];

for (const [name, command, expected] of matrix) {
  test(`guard powershell: ${name}`, () => {
    assert.equal(powershell(command, alpha), expected, command);
  });
}

test("guard powershell asks quickly on a hostile command", () => {
  const started = Date.now();
  assert.equal(powershell(`Remove-Item ${"a ".repeat(40000)}`), "ask");
  assert.ok(Date.now() - started < 1000);
});

const splitTable = [
  [
    "two statements",
    "a b; c d",
    [
      ["a", "b"],
      ["c", "d"],
    ],
  ],
  ["a pipeline", "a | b", [["a"], ["b"]]],
  ["chain operators", "a && b || c", [["a"], ["b"], ["c"]]],
  ["newlines", "a\r\nb", [["a"], ["b"]]],
  ["single quotes", "a 'x y' 'it''s'", [["a", "x y", "it's"]]],
  ["double quotes", 'a "x y" "q""r"', [["a", "x y", 'q"r']]],
  ["a backtick escape", "a x` y", [["a", "x y"]]],
  ["commas split items", "a x, y", [["a", "x", "y"]]],
  ["a call operator at the start", "& a b", [["a", "b"]]],
  ["a script block", "a { b c }", [["a"], ["b", "c"]]],
  ["a line comment", "a # b\nc", [["a"], ["c"]]],
  ["a block comment", "a <# b #> c", [["a", "c"]]],
];

for (const [name, command, expected] of splitTable) {
  test(`powershell splitter: ${name}`, () => {
    const parsed = splitPowerShell(command);
    assert.equal(parsed.ok, true);
    assert.deepEqual(
      parsed.segments.map((segment) => segment.words.map((word) => word.text)),
      expected,
    );
  });
}

const unreadable = [
  ["an open quote", "a 'b"],
  ["an open double quote", 'a "b'],
  ["an open block comment", "a <# b"],
  ["a here-string", "a @'\nb\n'@"],
  ["a subexpression in a string", 'a "$(b)"'],
];

for (const [name, command] of unreadable) {
  test(`powershell splitter cannot read ${name}`, () => {
    assert.equal(splitPowerShell(command).ok, false);
  });
}

const fromBash = [
  [
    "a recursive delete",
    `powershell -Command "Remove-Item -Recurse ${ws}"`,
    "deny",
  ],
  ["pwsh.exe with flags", `pwsh.exe -NoProfile -c 'rm -r ~'`, "deny"],
  ["an encoded command", "powershell -enc AAAA", "ask"],
  ["a harmless command", 'powershell -Command "Get-Date"', "pass"],
];

for (const [name, command, expected] of fromBash) {
  test(`guard bash hands PowerShell to the PowerShell rules: ${name}`, () => {
    assert.equal(shell(command, alpha), expected, command);
  });
}

test("the PowerShell tool is matched and normalised like Bash", () => {
  const event = claude.normalize(
    JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "PowerShell",
      tool_input: { command: "Get-Date" },
    }),
  );
  assert.equal(event.tool, "shell");
  assert.equal(event.shellDialect, "powershell");
  assert.match(
    claude.toolsFor(["shell"]).join("|"),
    /^Bash\|PowerShell\|Monitor$/,
  );
});
