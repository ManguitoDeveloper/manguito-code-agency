export const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

const LONG_VALUE_OPTIONS = new Set(["--rcfile", "--init-file", "--emulate"]);
const UPPER_O_SHELLS = new Set(["bash", "sh", "dash"]);
const SHORT_CLUSTER = /^[-+][a-zA-Z]+$/;
const REDIRECT = /^(?:\d+|&|\{\w+\})?(?:>>?\|?|<<?<?|>&|<&|&>>?)([^\s;|&()]*)$/;

function isCommandCluster(arg) {
  return SHORT_CLUSTER.test(arg) && arg.includes("c");
}

function clusterValues(arg, shell) {
  let count = 0;
  for (const letter of arg) {
    if (letter === "o") count += 1;
    if (letter === "O" && UPPER_O_SHELLS.has(shell)) count += 1;
  }
  return count;
}

function valueCount(arg, shell) {
  if (LONG_VALUE_OPTIONS.has(arg)) return 1;
  if (arg === "-T" || arg === "+T") return shell === "ksh" ? 1 : 0;
  if (SHORT_CLUSTER.test(arg)) return clusterValues(arg, shell);
  return 0;
}

function walkedOperand(args, shell) {
  let command = false;
  let at = 0;
  while (at < args.length) {
    const arg = args[at];
    const redirect = REDIRECT.exec(arg);
    if (redirect !== null) {
      at += redirect[1] === "" ? 2 : 1;
      continue;
    }
    if (arg === "--" || arg === "-") {
      at += 1;
      break;
    }
    if (!/^[-+]./.test(arg)) break;
    if (isCommandCluster(arg)) command = true;
    at += 1 + valueCount(arg, shell);
  }
  return command && at < args.length ? at : -1;
}

export function commandOperands(args, shell) {
  const operands = new Set();
  const walked = walkedOperand(args, shell);
  if (walked !== -1) operands.add(walked);
  for (let at = 0; at + 1 < args.length; at += 1) {
    if (isCommandCluster(args[at])) operands.add(at + 1);
  }
  return [...operands].sort((a, b) => a - b);
}
