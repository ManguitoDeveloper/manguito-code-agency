import { programName } from "./wrappers.mjs";

const POSIX = "posix";
const CSH = "csh";
const FISH = "fish";
const RUNNER = "runner";
const SCANNED = new Set([FISH, RUNNER]);

const LONG_VALUE_OPTIONS = new Set(["--rcfile", "--init-file", "--emulate"]);
const SHORT_CLUSTER = /^[-+][a-zA-Z]+$/;
const REDIRECT = /^(?:\d+|&|\{\w+\})?(?:>>?\|?|<<?<?|>&|<&|&>>?)([^\s;|&()]*)$/;
const MIN_LONG_PREFIX = 3;
const ASCENDING = (a, b) => a - b;
const DEFAULT_ROW = { family: POSIX };

const BASH = { family: POSIX, upperO: true };
const KSH = { family: POSIX, firstOperand: true, valueT: true };
const CSHELL = { family: CSH, endOptions: "-b" };
const SU = {
  family: RUNNER,
  shortCommands: "cC",
  longCommands: ["--command", "--session-command"],
};

export const SHELL_TABLE = {
  sh: BASH,
  bash: BASH,
  dash: BASH,
  rbash: BASH,
  zsh: { family: POSIX },
  ash: { family: POSIX },
  hush: { family: POSIX },
  posh: { family: POSIX },
  yash: {
    family: POSIX,
    longCommands: ["--cmdline"],
    optionCommand: "cmdline",
  },
  ksh: KSH,
  ksh93: KSH,
  pdksh: KSH,
  rksh: KSH,
  mksh: KSH,
  lksh: KSH,
  oksh: KSH,
  loksh: KSH,
  csh: CSHELL,
  tcsh: CSHELL,
  fish: {
    family: FISH,
    shortCommands: "cC",
    longCommands: ["--command", "--init-command"],
    longFlags: ["--interactive", "--login", "--no-config", "--no-execute"],
  },
  su: SU,
  runuser: SU,
  script: {
    family: RUNNER,
    shortCommands: "c",
    longCommands: ["--command"],
  },
};

export const FLOOR_SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

export function hasFunctions(shell) {
  const { family } = rowFor(shell);
  return family === POSIX || family === FISH;
}

export function shellName(token) {
  const name = programName(token);
  return Object.hasOwn(SHELL_TABLE, name) ? name : null;
}

function rowFor(shell) {
  return Object.hasOwn(SHELL_TABLE, shell) ? SHELL_TABLE[shell] : DEFAULT_ROW;
}

function isCommandCluster(arg) {
  return SHORT_CLUSTER.test(arg) && arg.includes("c");
}

function clusterValues(arg, row) {
  let count = 0;
  for (const letter of arg) {
    if (letter === "o") count += 1;
    if (letter === "O" && row.upperO === true) count += 1;
  }
  return count;
}

function valueCount(arg, row) {
  if (LONG_VALUE_OPTIONS.has(arg)) return 1;
  if (arg === "-T" || arg === "+T") return row.valueT === true ? 1 : 0;
  if (SHORT_CLUSTER.test(arg)) return clusterValues(arg, row);
  return 0;
}

function splitLong(arg) {
  const equals = arg.indexOf("=");
  if (equals === -1) return { given: arg, inline: null };
  return { given: arg.slice(0, equals), inline: arg.slice(equals + 1) };
}

function longCommand(row, arg) {
  if (row.longCommands === undefined || !arg.startsWith("--")) return null;
  const { given, inline } = splitLong(arg);
  if (given.length < MIN_LONG_PREFIX) return null;
  if (row.longFlags?.includes(given)) return null;
  const hit = row.longCommands.some((name) => name.startsWith(given));
  return hit ? { inline } : null;
}

function shortCommand(row, arg) {
  if (row.shortCommands === undefined) return null;
  if (!arg.startsWith("-") || arg.startsWith("--") || arg.length < 2) {
    return null;
  }
  for (let at = 1; at < arg.length; at += 1) {
    if (!/[a-zA-Z]/.test(arg[at])) return null;
    if (row.shortCommands.includes(arg[at])) {
      const rest = arg.slice(at + 1);
      return { inline: rest === "" ? null : rest };
    }
  }
  return null;
}

function namesCommandOption(row, args, at) {
  if (row.optionCommand === undefined) return false;
  if (args[at] === "-o") return args[at + 1] === row.optionCommand;
  return args[at] === `-o${row.optionCommand}`;
}

function endsOptions(row, arg) {
  return arg === "--" || arg === "-" || arg === row.endOptions;
}

function walkedOperand(args, row, floor) {
  let command = false;
  let at = 0;
  while (at < args.length) {
    const arg = args[at];
    const redirect = REDIRECT.exec(arg);
    if (redirect !== null) {
      at += redirect[1] === "" ? 2 : 1;
      continue;
    }
    if (endsOptions(row, arg)) {
      at += 1;
      break;
    }
    if (!/^[-+]./.test(arg)) break;
    if (isCommandCluster(arg) || longCommand(row, arg) !== null) command = true;
    if (namesCommandOption(row, args, at)) command = true;
    at += 1 + valueCount(arg, row);
  }
  const runsOperand = command || (!floor && row.firstOperand === true);
  return runsOperand && at < args.length ? at : -1;
}

function keptWithoutRedirects(args) {
  const kept = [];
  for (let at = 0; at < args.length; at += 1) {
    const redirect = REDIRECT.exec(args[at]);
    if (redirect === null) kept.push(at);
    else if (redirect[1] === "") at += 1;
  }
  return kept;
}

function scannedReads(args, row) {
  const reads = [];
  for (let at = 0; at < args.length; at += 1) {
    const found = longCommand(row, args[at]) ?? shortCommand(row, args[at]);
    if (found === null) continue;
    if (found.inline === null) {
      if (at + 1 < args.length) reads.push({ at: at + 1, inline: null });
    } else {
      reads.push({ at, inline: found.inline });
    }
  }
  return reads;
}

function walkedOperands(args, row, floor) {
  const operands = new Set();
  const walked = walkedOperand(args, row, floor);
  if (walked !== -1) operands.add(walked);
  if (!floor) {
    const kept = keptWithoutRedirects(args);
    const stripped = walkedOperand(
      kept.map((at) => args[at]),
      row,
      floor,
    );
    if (stripped !== -1) operands.add(kept[stripped]);
  }
  for (let at = 0; at + 1 < args.length; at += 1) {
    if (isCommandCluster(args[at])) operands.add(at + 1);
  }
  return operands;
}

export function commandOperands(args, shell, { floor = false } = {}) {
  const row = rowFor(shell);
  if (floor || !SCANNED.has(row.family)) {
    return [...walkedOperands(args, row, floor)].sort(ASCENDING);
  }
  const operands = scannedReads(args, row)
    .filter((read) => read.inline === null)
    .map((read) => read.at);
  return [...new Set(operands)].sort(ASCENDING);
}

export function inlineCommands(args, shell) {
  const row = rowFor(shell);
  if (!SCANNED.has(row.family)) return [];
  return scannedReads(args, row)
    .filter((read) => read.inline !== null)
    .map((read) => ({ at: read.at, text: read.inline }));
}
