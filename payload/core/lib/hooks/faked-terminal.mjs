const QUOTES = /["'`]/g;
const SEPARATORS = /[;|&()<>{}\n\r]+/;
const BLANKS = /[\s[\],]+/;
const PREFIXES = new Set([
  "env",
  "sudo",
  "command",
  "exec",
  "nohup",
  "time",
  "nice",
  "builtin",
]);
const ANSWERS = new Set(["allow", "refuse", "clear"]);
const KIT_PROGRAMS = new Set(["mca", "mca.mjs", "agency.mjs"]);
const KIT_SCRIPT_TAILS = ["mca.mjs", "agency.mjs"];

export const FAKED_TERMINAL_ASK =
  "Guard: this command answers a skill's program question or fakes the terminal that answer needs. The answer is the owner's: run it in your own terminal, not through the agent.";

function leaf(token) {
  return token.split(/[\\/]/).pop().toLowerCase();
}

function endsInKitScript(token) {
  const lower = token.toLowerCase();
  return KIT_SCRIPT_TAILS.some((tail) => lower.endsWith(tail));
}

function namesKit(token) {
  return (
    KIT_PROGRAMS.has(leaf(token)) ||
    endsInKitScript(leaf(token)) ||
    token.toLowerCase().includes("manguito-code-agency")
  );
}

function answersConsent(tokens) {
  const cli = tokens.findIndex(endsInKitScript);
  if (cli === -1) return false;
  const after = tokens.slice(cli + 1).map((token) => token.toLowerCase());
  const consent = after.indexOf("consent");
  return consent !== -1 && after.slice(consent + 1).some((t) => ANSWERS.has(t));
}

function tokensOf(text) {
  return text
    .replace(QUOTES, "")
    .split(SEPARATORS)
    .map((segment) => segment.split(BLANKS).filter((token) => token !== ""));
}

function runsScript(tokens) {
  const index = tokens.findIndex(
    (token) => !PREFIXES.has(token) && !token.includes("="),
  );
  return index !== -1 && leaf(tokens[index]) === "script";
}

function fakesInSegment(tokens) {
  if (!tokens.some(namesKit)) return false;
  const flagged = tokens.some((token) =>
    token.toLowerCase().startsWith("--allow-scripts"),
  );
  return flagged || answersConsent(tokens);
}

export function fakesOwnerTerminal(command) {
  for (const text of [
    command.replaceAll("\\", ""),
    command.replaceAll("\\", "/"),
  ]) {
    const segments = tokensOf(text);
    const wrapped =
      segments.some(runsScript) &&
      segments.some((tokens) => tokens.some(namesKit));
    if (wrapped || segments.some(fakesInSegment)) return true;
  }
  return false;
}
