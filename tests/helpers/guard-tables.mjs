import { quoteSingle } from "../../scripts/guard-differential.mjs";

export const psQuote = (text) => `'${text.replaceAll("'", "''")}'`;

export function nest(shellWord, text, levels) {
  let wrapped = text;
  for (let level = 0; level < levels; level += 1) {
    wrapped = `${shellWord} ${quoteSingle(wrapped)}`;
  }
  return wrapped;
}

export function harnessesFor({ shell, powershell, antigravity }) {
  return [
    ["Claude bash", (command) => shell(command)],
    [
      "Claude PowerShell nesting bash",
      (command) => powershell(`bash -c ${psQuote(command)}`),
    ],
    ["Antigravity", (command) => antigravity(command)],
  ];
}

export function payloadsFor(ws) {
  return [
    ["a home delete", "rm -rf ~"],
    ["a force push to main", "git push -f origin main"],
    ["a kit write", `touch ${ws}/.agents/kit.json`],
  ];
}
