export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const FLAG = "flag";
const VALUE = "value";
const OPTIONAL = "optional";
const QUERY = "query";
const SHELL = "shell";
const EDIT = "edit";
const CHDIR = "chdir";
const SPLIT = "split";
const OUTPUT = "output";
const TAKES_VALUE = new Set([VALUE, CHDIR, SPLIT, OUTPUT]);
const SAFE_WORD = /^[\w@%+=:,./~^-]+$/;
const SHOWN_OPTION_CHARS = 40;
const PROGRAM_EXTENSIONS = new Set(["exe", "cmd", "bat", "ps1", "com"]);
const UNREAD_SPLIT =
  "Guard: env -S splits its value with backslash and ${…} rules the guard does not read. Confirm it by hand.";
const UNREAD_EVAL =
  "Guard: eval runs text the shell builds from an expansion, which the guard cannot read. Confirm it by hand.";
const EXPANSION = /[$`]/;

const SUDO = {
  assign: true,
  endOptions: true,
  options: {
    "-u": VALUE,
    "-g": VALUE,
    "-h": VALUE,
    "-p": VALUE,
    "-C": VALUE,
    "-D": CHDIR,
    "-r": VALUE,
    "-R": VALUE,
    "-t": VALUE,
    "-T": VALUE,
    "-U": VALUE,
    "-A": FLAG,
    "-B": FLAG,
    "-b": FLAG,
    "-E": FLAG,
    "-H": FLAG,
    "-k": FLAG,
    "-N": FLAG,
    "-n": FLAG,
    "-P": FLAG,
    "-S": FLAG,
    "-s": SHELL,
    "-i": SHELL,
    "-e": EDIT,
    "-l": QUERY,
    "-v": QUERY,
    "-K": QUERY,
    "-V": QUERY,
    "--user": VALUE,
    "--group": VALUE,
    "--host": VALUE,
    "--prompt": VALUE,
    "--close-from": VALUE,
    "--chdir": CHDIR,
    "--chroot": VALUE,
    "--role": VALUE,
    "--type": VALUE,
    "--command-timeout": VALUE,
    "--other-user": VALUE,
    "--preserve-env": OPTIONAL,
    "--askpass": FLAG,
    "--background": FLAG,
    "--bell": FLAG,
    "--set-home": FLAG,
    "--non-interactive": FLAG,
    "--preserve-groups": FLAG,
    "--reset-timestamp": FLAG,
    "--stdin": FLAG,
    "--no-update": FLAG,
    "--shell": SHELL,
    "--login": SHELL,
    "--edit": EDIT,
    "--list": QUERY,
    "--validate": QUERY,
    "--remove-timestamp": QUERY,
    "--version": QUERY,
    "--help": QUERY,
  },
};

const BASE_WRAPPERS = {
  sudo: SUDO,
  sudoedit: { ...SUDO, edits: true },
  doas: {
    endOptions: true,
    options: {
      "-u": VALUE,
      "-C": VALUE,
      "-a": VALUE,
      "-L": FLAG,
      "-n": FLAG,
      "-s": SHELL,
    },
  },
  exec: {
    endOptions: true,
    options: { "-a": VALUE, "-c": FLAG, "-l": FLAG },
  },
  time: {
    endOptions: true,
    parenTail: true,
    options: {
      "-p": FLAG,
      "-a": FLAG,
      "-v": FLAG,
      "-l": FLAG,
      "-h": FLAG,
      "-q": FLAG,
      "-f": VALUE,
      "-o": OUTPUT,
      "-V": QUERY,
      "--portability": FLAG,
      "--append": FLAG,
      "--verbose": FLAG,
      "--quiet": FLAG,
      "--format": VALUE,
      "--output": OUTPUT,
      "--help": QUERY,
      "--version": QUERY,
    },
  },
  command: {
    endOptions: true,
    options: { "-p": FLAG, "-v": QUERY, "-V": QUERY },
  },
  env: {
    assign: true,
    endOptions: true,
    dashAlone: true,
    options: {
      "-i": FLAG,
      "-0": FLAG,
      "-v": FLAG,
      "-u": VALUE,
      "-a": VALUE,
      "-P": VALUE,
      "-C": CHDIR,
      "-S": SPLIT,
      "--ignore-environment": FLAG,
      "--null": FLAG,
      "--debug": FLAG,
      "--list-signal-handling": FLAG,
      "--unset": VALUE,
      "--argv0": VALUE,
      "--chdir": CHDIR,
      "--split-string": SPLIT,
      "--block-signal": OPTIONAL,
      "--default-signal": OPTIONAL,
      "--ignore-signal": OPTIONAL,
      "--help": QUERY,
      "--version": QUERY,
    },
  },
  nohup: {
    endOptions: true,
    options: { "--help": QUERY, "--version": QUERY },
  },
  busybox: {
    endOptions: true,
    options: { "--list": QUERY, "--list-full": QUERY, "--help": QUERY },
  },
  toybox: {
    endOptions: true,
    options: { "--help": QUERY, "--version": QUERY },
  },
};

const KEYWORD_WRAPPERS = {
  builtin: { endOptions: true, options: {} },
  eval: { endOptions: true, evalLine: true, options: {} },
};

export const WRAPPERS = { ...BASE_WRAPPERS, ...KEYWORD_WRAPPERS };

export function wrapperTable(keywords) {
  return keywords ? WRAPPERS : BASE_WRAPPERS;
}

export function programName(token) {
  const slash = Math.max(token.lastIndexOf("/"), token.lastIndexOf("\\"));
  const name = token.slice(slash + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot > 0 && PROGRAM_EXTENSIONS.has(name.slice(dot + 1))) {
    return name.slice(0, dot);
  }
  return name;
}

export function isWrapper(name, table = WRAPPERS) {
  return Object.hasOwn(table, name);
}

function resolveLong(options, key) {
  if (Object.hasOwn(options, key)) return key;
  const matches = Object.keys(options).filter(
    (name) => name.startsWith("--") && name.startsWith(key),
  );
  return matches.length === 1 ? matches[0] : null;
}

function quoteWord(word) {
  if (SAFE_WORD.test(word)) return word;
  return `'${word.split("'").join("'\\''")}'`;
}

function unknownOption(parsed, state, token) {
  parsed.unknown = true;
  parsed.asks.push(
    `Guard: ${parsed.name} was given an option the guard does not know (${token.slice(0, SHOWN_OPTION_CHARS)}). Confirm it by hand.`,
  );
  state.at += 1 + state.extra;
  state.extra = 0;
}

function applyOption(parsed, state, kind, value, resolveDir) {
  if (kind === QUERY) parsed.runs = false;
  else if (kind === SHELL) state.shell = true;
  else if (kind === EDIT) state.edit = true;
  else if (value === undefined) return;
  else if (kind === CHDIR) parsed.cwd = resolveDir(parsed.cwd, value);
  else if (kind === OUTPUT) parsed.writes.push(resolveDir(parsed.cwd, value));
  else if (kind === SPLIT) {
    state.splits.push(value);
    if (value.includes("\\") || value.includes("${")) {
      parsed.asks.push(UNREAD_SPLIT);
    }
  }
}

function takeValue(kind, inline, tokens, parsed, state, resolveDir) {
  if (inline !== undefined) {
    applyOption(parsed, state, kind, inline, resolveDir);
    state.at += 1;
  } else {
    applyOption(parsed, state, kind, tokens[state.at + 1], resolveDir);
    state.at += 2;
  }
}

function readLong(row, tokens, parsed, state, resolveDir) {
  const token = tokens[state.at];
  const equals = token.indexOf("=");
  const given = equals === -1 ? token : token.slice(0, equals);
  const key = resolveLong(row.options, given);
  if (key === null) {
    unknownOption(parsed, state, token);
  } else if (!TAKES_VALUE.has(row.options[key])) {
    applyOption(parsed, state, row.options[key], undefined, resolveDir);
    state.at += 1;
  } else {
    const inline = equals === -1 ? undefined : token.slice(equals + 1);
    takeValue(row.options[key], inline, tokens, parsed, state, resolveDir);
  }
}

function readShort(row, tokens, parsed, state, resolveDir) {
  const token = tokens[state.at];
  for (let i = 1; i < token.length; i += 1) {
    const key = `-${token[i]}`;
    if (!Object.hasOwn(row.options, key)) {
      unknownOption(parsed, state, token);
      return;
    }
    const kind = row.options[key];
    if (TAKES_VALUE.has(kind)) {
      const attached = token.slice(i + 1);
      const inline = attached === "" ? undefined : attached;
      takeValue(kind, inline, tokens, parsed, state, resolveDir);
      return;
    }
    applyOption(parsed, state, kind, undefined, resolveDir);
  }
  state.at += 1;
}

function gluedParen(token) {
  return token.startsWith("-") && token.indexOf("(") > 0;
}

function walkOptions(row, tokens, parsed, state, resolveDir) {
  let optionsEnded = false;
  while (state.at < tokens.length) {
    const token = tokens[state.at];
    if (row.assign && ASSIGNMENT.test(token)) {
      state.at += 1;
    } else if (optionsEnded) {
      return;
    } else if (row.parenTail === true && gluedParen(token)) {
      state.tail = token.slice(token.indexOf("("));
      state.at += 1;
      return;
    } else if (token === "--" && row.endOptions) {
      optionsEnded = true;
      state.at += 1;
    } else if (token === "-" && row.dashAlone) {
      state.at += 1;
    } else if (token.startsWith("--") && token.length > 2) {
      readLong(row, tokens, parsed, state, resolveDir);
    } else if (token.startsWith("-") && token.length > 1) {
      readShort(row, tokens, parsed, state, resolveDir);
    } else {
      return;
    }
  }
}

function finish(row, tokens, parsed, state, resolveDir) {
  let skip = row.operands ?? 0;
  while (skip > 0 && state.at < tokens.length) {
    state.at += 1;
    skip -= 1;
  }
  let rest = tokens.slice(state.at);
  if (state.tail !== null) rest = [state.tail, ...rest];
  if (state.edit) {
    const files = rest.filter((word) => !word.startsWith("-"));
    parsed.writes.push(...files.map((word) => resolveDir(parsed.cwd, word)));
    parsed.runs = false;
  }
  if (!parsed.runs) rest = [];
  if (state.shell && rest.some((word) => /\s/.test(word))) {
    parsed.nested.push(rest.join(" "));
  }
  if (row.evalLine === true && parsed.runs) {
    parsed.eval = true;
    parsed.opaque = rest.some((word) => EXPANSION.test(word));
    if (parsed.opaque) parsed.asks.push(UNREAD_EVAL);
    if (rest.length > 0) parsed.nested.push(rest.join(" "));
    rest = [];
  }
  const split = state.splits.join(" ");
  if (split.trim() !== "" && parsed.runs) {
    parsed.nested.push([parsed.name, split, ...rest.map(quoteWord)].join(" "));
    rest = [];
  }
  parsed.rest = rest;
}

export function parseWrapper(
  tokens,
  cwd,
  resolveDir,
  extra = 0,
  table = WRAPPERS,
) {
  const name = programName(tokens[0]);
  if (!isWrapper(name, table)) return null;
  const row = table[name];
  const parsed = {
    name,
    cwd,
    rest: [],
    nested: [],
    writes: [],
    asks: [],
    unknown: false,
    runs: true,
    eval: false,
    opaque: false,
  };
  const state = {
    at: 1,
    extra,
    shell: false,
    edit: row.edits === true,
    splits: [],
    tail: null,
  };
  walkOptions(row, tokens, parsed, state, resolveDir);
  finish(row, tokens, parsed, state, resolveDir);
  return parsed;
}
