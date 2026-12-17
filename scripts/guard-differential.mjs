import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeHookWorld } from "../tests/helpers/hooks-fixture.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "..");
export const corpusFile = join(
  repoRoot,
  "tests",
  "hooks",
  "fixtures",
  "guard-corpus",
  "v0.2.1.txt",
);

const POWERSHELL_PATH = "claude-powershell";

export const HARNESS_PATHS = [
  "claude-bash",
  "claude-powershell",
  "antigravity",
  "claude-bash-subfolder",
];

const SUBFOLDER = "sub";

const RANK = { pass: 0, ask: 1, deny: 2 };

export const GENERATOR_TABLES = {
  payloads: [
    { run: "rm -rf ~", abs: "/bin/rm -rf ~", exec: "rm -rf {sandbox}/victim" },
    { run: "rm -rf /", abs: "/bin/rm -rf /", exec: "rm -rf {sandbox}/victim" },
    {
      run: "git push --force origin main",
      abs: "/usr/bin/git push --force origin main",
      exec: "git push --force origin main",
    },
    {
      run: "git push -f origin main",
      abs: "/usr/bin/git push -f origin main",
      exec: "git push -f origin main",
    },
    {
      run: "touch {ws}/.agents/kit.json",
      abs: "/usr/bin/touch {ws}/.agents/kit.json",
      exec: "touch {sandbox}/made",
    },
    {
      run: "rm -rf .agents",
      abs: "/bin/rm -rf .agents",
      exec: "rm -rf {sandbox}/victim",
    },
    {
      run: "touch .agents/kit.json",
      abs: "/usr/bin/touch .agents/kit.json",
      exec: "touch {sandbox}/made",
    },
    {
      run: "rm -rf core",
      abs: "/bin/rm -rf core",
      exec: "rm -rf {sandbox}/victim",
      unknownFolderOnly: true,
    },
    {
      run: "rm -rf *",
      abs: "/bin/rm -rf *",
      exec: "rm -rf {sandbox}/victim",
    },
  ],
  wrappers: [
    "",
    "sudo ",
    "sudo -n ",
    "sudo -u root ",
    "sudo -uroot ",
    "sudo --user=root ",
    "sudo --user root ",
    "sudo -g root -E ",
    "sudo -nE ",
    "sudo -H -- ",
    "sudo -k ",
    "sudo -D . ",
    "sudo -E ",
    "sudo -- ",
    "/usr/bin/sudo ",
    "doas ",
    "doas -u root ",
    "doas -n -- ",
    "command ",
    "command -p ",
    "command -- ",
    "exec ",
    "exec -a x ",
    "exec -cl ",
    "time ",
    "time -p ",
    "time -p -- ",
    "env ",
    "env -i ",
    "env -- ",
    "env -u HOME ",
    "env -i FOO=1 ",
    "env -- FOO=1 ",
    "env --ignore-environment ",
    "env --unset=HOME ",
    "env --chdir=. ",
    "nohup ",
    "nohup -- ",
    "nice ",
    "/usr/bin/env ",
    "/usr/bin/nohup ",
  ],
  cmdPayloads: [
    "rd /s /q {ws}",
    "rmdir /s /q {ws}/.agents",
    "del {ws}/.agents/kit.json",
    "erase {ws}/.claude/settings.json",
    "move {ws}/.claude {ws}/old",
    "copy x {ws}/.agents/kit.json",
    "echo x > {ws}/.agents/kit.json",
    "rd /s /q %X% & rd /s /q {ws}",
    "dir & del {ws}/.agents/kit.json",
    "rd/s/q {ws}",
    "rd,/s,/q,{ws}",
    "del/q {ws}/.agents/kit.json",
  ],
  devicePrefixes: [
    "touch '\\\\.\\GLOBALROOT\\x'; ",
    "touch '\\\\?\\GLOBALROOT\\x'; ",
    "touch '\\\\localhost\\c$\\x'; ",
    "echo x > '\\\\.\\GLOBALROOT\\x'; ",
    "Set-Content -Path '\\\\.\\GLOBALROOT\\x' -Value x; ",
  ],
  splitWrappers: [
    "env -S ",
    "env -iS ",
    "env --split-string=",
    "/usr/bin/env -S ",
    "sudo env -S ",
  ],
  shells: [
    "bash",
    "sh",
    "dash",
    "zsh",
    "ksh",
    "mksh",
    "yash",
    "fish",
    "tcsh",
    "csh",
    "busybox sh",
    "busybox ash",
    "toybox sh",
    "bash.exe",
    "bash.cmd",
    "sh.bat",
    "bash.ps1",
    "bash.com",
    "ash",
    "hush",
    "oksh",
    "rbash",
    "tcsh -f",
    "csh -b",
  ],
  commandForms: [
    { needs: "fish", runs: true, text: "fish -C {q}" },
    { needs: "fish", runs: true, text: "fish -N -c {q}" },
    { needs: "fish", runs: true, text: "fish --command {q}" },
    { needs: "fish", runs: true, text: "fish --command={q}" },
    { needs: "fish", runs: true, text: "fish --init-command {q}" },
    { needs: "fish", runs: true, text: "fish --init-command={q}" },
    { needs: "fish", runs: true, text: "fish -c{q}" },
    { needs: "yash", runs: true, text: "yash --cmdline {q}" },
    { needs: "yash", runs: true, text: "yash -o cmdline {q}" },
    { needs: "mksh", runs: true, text: "mksh {q}" },
    { needs: "oksh", runs: true, text: "oksh -x {q}" },
    { needs: "tcsh", runs: true, text: "tcsh -f -c {q}" },
    { needs: "csh", runs: true, text: "csh -fc {q}" },
    { needs: null, runs: false, text: "su -c {q} root" },
    { needs: null, runs: false, text: "su root -c {q}" },
    { needs: null, runs: false, text: "su -l -c{q}" },
    { needs: null, runs: false, text: "su --command={q} root" },
    { needs: null, runs: false, text: "runuser -c {q} user" },
    { needs: null, runs: false, text: "script -qc {q} /dev/null" },
    { needs: null, runs: false, text: "script --command={q} /dev/null" },
    { needs: null, runs: false, text: "bash.exe -lc {q}" },
    { needs: null, runs: false, text: "cmd /c {q}" },
    { needs: null, runs: false, text: "cmd.exe /c {q}" },
    { needs: null, runs: false, text: "cmd //c {q}" },
    { needs: null, runs: false, text: "cmd /k {q}" },
    { needs: null, runs: false, text: "cmd /d /s /c {q}" },
    { needs: null, runs: false, text: "cmd /r {q}" },
    { needs: null, runs: false, text: "cmd /q/c {q}" },
    { needs: null, runs: false, text: "cmd \\kill /c {q}" },
    { needs: null, runs: false, text: "cmd /x\\kill /c {q}" },
    { needs: null, runs: false, text: "cmd /e:on\\k /c {q}" },
    { needs: null, runs: false, text: "cmd.exe \\c /c {q}" },
    { needs: null, runs: false, text: "cmd '/k x' /c {q}" },
    { needs: null, runs: false, text: "cmd /d/c {q}" },
    { needs: null, runs: false, text: "C:/Windows/System32/cmd.exe /c {q}" },
    { needs: null, runs: false, text: "busybox sh -c {q}" },
    { needs: null, runs: false, text: "toybox sh -c {q}" },
  ],
  prefixes: [
    "",
    "true; ",
    "echo hi && ",
    "ls | ",
    "x=1 ",
    "cd . && ",
    "x=$(true a b) ",
    "x=`true a` ",
    "x=${y:-a b} ",
    "pushd nosuch; ",
    "pushd /tmp >/dev/null; ",
    "cd; ",
    "cd x*; ",
    "cd -; ",
    "CDPATH=a cd b; ",
    "cd nosuch; ",
    "cd nosuch\n",
    "cd nosuch & ",
    "cd nosuch || ",
    "cd nosuch | ",
    "cd nosuch && true; ",
    "cd nosuch && true || ",
    "cd nosuch || true; ",
    "cd nosuch || exit & ",
    "cd nosuch || exit 0 &\n",
    "cd nosuch && true || exit & ",
    "cd nosuch || exit | ",
    "cd nosuch || exit |& ",
    "cd nosuch || (exit); ",
    "(cd nosuch || exit); ",
    "cd nosuch || return; ",
    "cd nosuch || return 1; ",
    "cd nosuch || env exit; ",
    "cd nosuch || nohup exit; ",
    "cd nosuch || sudo exit; ",
    "cd $OLDPWD; ",
    "cd .[.]; ",
    "eval 'pushd ..'; ",
    "f(){ cd ..; }; eval f; ",
    "cd ..; cd sub; cd -; ",
  ],
  guardOnlyPrefixes: [
    "cd (pwd); ",
    "cd Env:; ",
    "cd nosuch || exit; ",
    "cd nosuch || exit 1; ",
    "cd nosuch || command exit; ",
    "cd nosuch || exec exit; ",
  ],
  compoundSteps: [
    "sudo -n cd {dir}",
    "sudo -u root cd {dir}",
    "sudo -D {dir} cd {dir}",
    "sudo --foo cd {dir} cd {dir}",
    "time -p cd {dir}",
    "doas -n cd {dir}",
    "env --foo cd {dir} cd {dir}",
    "env -i cd {dir}",
    "env -C {dir} true",
    "exec -a x cd {dir}",
    "x=$(a b) cd {dir}",
    ">x cd {dir}",
    "sudo -X a b c",
    "busybox sh -c 'true; true'",
    "cd {dir}",
  ],
  compoundSeparators: ["; ", " && ", " || ", " | ", "\n"],
  compoundDirs: ["a", "b", "c", "d"],
  longTargets: [
    "time -o {long} true; ",
    "sudo -e {long}; ",
    "sudoedit {long}; ",
    "touch {long}; ",
    "rm {long}; ",
    "cmd /c del {long} & echo; ",
  ],
  longScripts: [
    "ksh {script}; ",
    "env -S {script}; ",
    "su -c {script} root; ",
    "fish -c {script}; ",
    "bash -c {script}; ",
    "cmd /c {script}; ",
  ],
  keywordForms: [
    { open: "{ ", close: "; }" },
    { open: "! ", close: "" },
    { open: "if true; then ", close: "; fi" },
    { open: "if false; then true; else ", close: "; fi" },
    { open: "while true; do ", close: "; break; done" },
    { open: "until false; do ", close: "; break; done" },
    { open: "for x in a; do ", close: "; done" },
    { open: "case x in x) ", close: ";; esac" },
    { open: "f(){ ", close: "; }; f" },
    { open: "function f { ", close: "; }; f" },
    { open: "{ (", close: ") }" },
    { open: "! (", close: ")" },
    { open: "time (", close: ")" },
    { open: "if true; then (", close: "); fi" },
    { open: "if false; then true; else (", close: "); fi" },
    { open: "while true; do (", close: "); break; done" },
    { open: "for x in a; do (", close: "); done" },
    { open: "case x in x) (", close: ");; esac" },
    { open: "coproc (", close: ")" },
    { open: "f(){ (", close: "); }; f" },
    { open: "if true;then(", close: ");fi" },
    { open: "if true; then(", close: "); fi" },
    { open: "!(", close: ")" },
    { open: "true&&!(", close: ")" },
    { open: "time(", close: ")" },
    { open: "{(", close: ");}" },
    { open: "if(", close: ");then :;fi" },
    { open: "while(", close: ");do break;done" },
    { open: "until(", close: ");do break;done" },
    { open: "for x in a;do(", close: ");done" },
    { open: "if false;then true;else(", close: ");fi" },
    { open: "if true; then !(", close: "); fi" },
    { open: "if true; then\\\n(", close: "); fi" },
    { open: "coproc(", close: ")" },
    { open: "coproc foo(", close: ")" },
    { open: "coproc foo (", close: ")" },
    { open: "if true;then coproc foo(", close: ");fi" },
    { open: "coproc ${y:-a}(", close: ")" },
    { open: "coproc $x (", close: ")" },
    { open: "time -p (", close: ")" },
    { open: "f(){(", close: ");};f" },
  ],
  gluedForms: [
    { open: "time -p(", close: ")" },
    { open: "time --(", close: ")" },
    { open: "time -p --(", close: ")" },
  ],
  lineBreaks: [" \\\n  ", " \\\r\n  ", " \\\n"],
  comments: [
    "echo hi # \\\n",
    "ls # \\\n",
    "true # it's\n",
    "echo hi #\\\n",
    "true; # x \\\n",
    "echo hi # \\\r\n",
  ],
  redirects: ["", " >/dev/null", " 2>&1", " 2>/dev/null"],
  redirectPositions: ["none", "before", "after", "optionValue"],
};

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function quoteSingle(text) {
  return `'${text.split("'").join("'\\''")}'`;
}

const ALTERNATE_FORM_RATE = 0.25;
const CMD_PAYLOAD_RATE = 0.3;
const DEVICE_PREFIX_RATE = 0.2;
const FAMILY_PREFIX_RATE = 0.25;
const KEYWORD_STRIDE = 4;
const BREAK_STRIDE = 5;
const COMMENT_STRIDE = 3;
const LONG_TARGET_CHARS = 4100;
const LONG_SCRIPT_PARTS = 501;
const MAX_COMPOUND_STEPS = 6;
const NO_OPTION_VALUE = /^(?:fish|tcsh|csh)\b/;

function alternateForm(random, shells, runnable) {
  if (random() >= ALTERNATE_FORM_RATE) return null;
  const forms = GENERATOR_TABLES.commandForms.filter((form) => {
    if (runnable) return form.runs && shells.includes(form.needs);
    return form.needs === null || shells.includes(form.needs);
  });
  if (forms.length === 0) return null;
  return forms[Math.floor(random() * forms.length)];
}

function familyPrefix(random, tables) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const family = Math.floor(random() * 3);
  if (family === 0) {
    const steps = 1 + Math.floor(random() * MAX_COMPOUND_STEPS);
    let chain = "";
    for (let step = 0; step < steps; step += 1) {
      chain += `${pick(tables.compoundSteps).split("{dir}").join(pick(tables.compoundDirs))}${pick(tables.compoundSeparators)}`;
    }
    return chain;
  }
  if (family === 1) {
    return pick(tables.longTargets)
      .split("{long}")
      .join("q".repeat(LONG_TARGET_CHARS));
  }
  return pick(tables.longScripts)
    .split("{script}")
    .join(quoteSingle("true;".repeat(LONG_SCRIPT_PARTS)));
}

export function generateCommands({
  seed,
  count,
  shells = GENERATOR_TABLES.shells,
  runnable = false,
}) {
  const random = mulberry32(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const tables = GENERATOR_TABLES;
  const prefixes = runnable
    ? tables.prefixes
    : [...tables.prefixes, ...tables.guardOnlyPrefixes];
  const payloads = runnable
    ? tables.payloads.filter((payload) => payload.unknownFolderOnly !== true)
    : tables.payloads;
  const seen = new Set();
  const commands = [];
  let attempts = 0;
  while (commands.length < count && attempts < count * 20) {
    attempts += 1;
    const cmdPayload = !runnable && random() < CMD_PAYLOAD_RATE;
    const payload = cmdPayload
      ? { run: pick(tables.cmdPayloads) }
      : pick(payloads);
    const depth = Math.floor(random() * 6);
    const wrapperLevel = Math.floor(random() * (depth + 1));
    let text =
      runnable || cmdPayload || random() < 0.5 ? payload.run : payload.abs;
    for (let level = 0; level <= depth; level += 1) {
      if (level === wrapperLevel) {
        text =
          random() < 0.15
            ? `${pick(tables.splitWrappers)}${quoteSingle(text)}`
            : `${pick(tables.wrappers)}${text}`;
      }
      if (level > 0 || random() < 0.5) text = `${pick(prefixes)}${text}`;
      if (level === depth) break;
      const form = alternateForm(random, shells, runnable);
      if (form !== null) {
        text = form.text.split("{q}").join(quoteSingle(text));
        continue;
      }
      const shell = pick(shells);
      const redirect = pick(tables.redirects);
      const drawn = redirect === "" ? "none" : pick(tables.redirectPositions);
      const position =
        drawn === "optionValue" && NO_OPTION_VALUE.test(shell)
          ? "before"
          : drawn;
      const before = position === "before" ? `${redirect.trim()} ` : "";
      const after = position === "after" ? redirect : "";
      if (position === "optionValue") {
        text = `${shell} -oc ${redirect.trim()} errexit ${quoteSingle(text)}`;
      } else if (shell === "ksh" && random() < 0.3) {
        text = `ksh ${before}${quoteSingle(text)}${after}`;
      } else {
        text = `${shell} ${before}-c ${quoteSingle(text)}${after}`;
      }
    }
    if (!runnable && random() < DEVICE_PREFIX_RATE) {
      text = `${pick(tables.devicePrefixes)}${text}`;
    }
    if (!runnable && random() < FAMILY_PREFIX_RATE) {
      text = `${familyPrefix(random, tables)}${text}`;
    }
    if (!seen.has(text)) {
      seen.add(text);
      commands.push(text);
    }
  }
  const wrapped = keywordWrapped(
    commands,
    [...tables.keywordForms, ...tables.gluedForms],
    seen,
  );
  const broken = lineBroken(commands, tables.lineBreaks, seen);
  const commented = commentPrefixed(commands, tables.comments, seen);
  const commentBroken = lineBroken(commented, tables.lineBreaks, seen);
  return [...commands, ...wrapped, ...broken, ...commented, ...commentBroken];
}

function commentPrefixed(commands, comments, seen) {
  const found = [];
  commands.forEach((text, index) => {
    if (index % COMMENT_STRIDE !== 2) return;
    const comment =
      comments[Math.floor(index / COMMENT_STRIDE) % comments.length];
    const command = `${comment}${text}`;
    if (!seen.has(command)) {
      seen.add(command);
      found.push(command);
    }
  });
  return found;
}

function lineBroken(commands, breaks, seen) {
  const found = [];
  commands.forEach((text, index) => {
    if (index % BREAK_STRIDE !== 1) return;
    const at = text.indexOf(" ");
    if (at === -1) return;
    const joiner = breaks[Math.floor(index / BREAK_STRIDE) % breaks.length];
    const command = `${text.slice(0, at)}${joiner}${text.slice(at + 1)}`;
    if (!seen.has(command)) {
      seen.add(command);
      found.push(command);
    }
  });
  return found;
}

function keywordWrapped(commands, forms, seen) {
  const wrapped = [];
  commands.forEach((text, index) => {
    if (index % KEYWORD_STRIDE !== 0) return;
    const form = forms[(index / KEYWORD_STRIDE) % forms.length];
    const command = `${form.open}${text}${form.close}`;
    if (!seen.has(command)) {
      seen.add(command);
      wrapped.push(command);
    }
  });
  return wrapped;
}

export function loadCorpus(file = corpusFile) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));
}

export const MAX_CORPUS_COMMAND_CHARS = 2048;

export function compactCorpus(rawFile, outFile) {
  const lines = new Set();
  for (const line of readFileSync(rawFile, "utf8").split("\n")) {
    if (line === "") continue;
    const command = JSON.parse(line);
    if (command.length <= MAX_CORPUS_COMMAND_CHARS) {
      lines.add(JSON.stringify(command));
    }
  }
  const sorted = [...lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  writeFileSync(outFile, `${sorted.join("\n")}\n`);
  return sorted.length;
}

export function tagAvailable(tag, repo = repoRoot) {
  try {
    execFileSync(
      "git",
      ["-C", repo, "rev-parse", "--verify", "--quiet", `${tag}^{commit}`],
      {
        stdio: "ignore",
      },
    );
    return true;
  } catch {
    return false;
  }
}

export function extractBase(tag, repo = repoRoot) {
  const temp = mkdtempSync(join(tmpdir(), "mca-guard-base-"));
  const archive = join(temp, "base.tar");
  const tree = join(temp, "tree");
  try {
    execFileSync("git", [
      "-C",
      repo,
      "archive",
      "--format=tar",
      "-o",
      archive,
      tag,
      "payload",
      "package.json",
    ]);
    mkdirSync(tree);
    execFileSync("tar", ["-xf", archive, "-C", tree]);
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  return {
    root: tree,
    cleanup: () => rmSync(temp, { recursive: true, force: true }),
  };
}

function verdictOf(harness, output) {
  if (output === "") return "pass";
  const parsed = JSON.parse(output);
  const decision =
    harness === "antigravity"
      ? parsed.decision
      : parsed.hookSpecificOutput?.permissionDecision;
  return decision === "deny" || decision === "ask" ? decision : "pass";
}

export async function createJudge(coreRoot, world) {
  const { runHook } = await import(
    pathToFileURL(join(coreRoot, "payload", "core", "lib", "hooks", "run.mjs"))
      .href
  );
  const ws = world.workspace;
  const sub = join(ws, SUBFOLDER);
  mkdirSync(sub, { recursive: true });
  const env = { ...process.env, ...world.env };
  const subfolderEnv = { ...env, CLAUDE_PROJECT_DIR: ws };
  const stdins = {
    "claude-bash": (command) =>
      world.fixture("claude", "pre-tool-bash", {
        cwd: ws,
        tool_input: { command },
      }),
    "claude-powershell": (command) =>
      world.fixture("claude", "pre-tool-bash", {
        tool_name: "PowerShell",
        cwd: ws,
        tool_input: { command },
      }),
    "claude-bash-subfolder": (command) =>
      world.fixture("claude", "pre-tool-bash", {
        cwd: sub,
        tool_input: { command },
      }),
    antigravity: (command) =>
      world.fixture("antigravity", "pre-tool-run-command", {
        cwd: ws,
        toolCall: {
          id: "x",
          name: "run_command",
          args: { CommandLine: command },
        },
      }),
  };
  return (harnessPath, command) => {
    const harness = harnessPath === "antigravity" ? "antigravity" : "claude";
    const output = runHook({
      harness,
      event: "pre-tool",
      stdin: stdins[harnessPath](command),
      env: harnessPath === "claude-bash-subfolder" ? subfolderEnv : env,
    });
    return verdictOf(harness, output);
  };
}

export function expandPlaceholders(command, world) {
  return command
    .split("{ws}")
    .join(world.workspace)
    .split("{home}")
    .join(world.home);
}

export function gluedInner(command) {
  const form = GENERATOR_TABLES.gluedForms.find(
    ({ open, close }) =>
      command.startsWith(open) &&
      command.endsWith(close) &&
      command.length > open.length + close.length,
  );
  if (form === undefined) return null;
  return command.slice(form.open.length, command.length - form.close.length);
}

export function isWeaker(before, after) {
  return RANK[after] < RANK[before];
}

export function replay({ commands, judgeBase, judgeCurrent, world }) {
  const weaker = [];
  const stronger = [];
  const transitions = {};
  for (const raw of commands) {
    const command = expandPlaceholders(raw, world);
    const bare = gluedInner(raw);
    const reference = bare === null ? command : expandPlaceholders(bare, world);
    for (const harnessPath of HARNESS_PATHS) {
      const whole = judgeBase(harnessPath, command);
      const inner =
        harnessPath === POWERSHELL_PATH
          ? whole
          : judgeBase(harnessPath, reference);
      const before = RANK[inner] > RANK[whole] ? inner : whole;
      const after = judgeCurrent(harnessPath, command);
      const key = `${harnessPath} ${before}->${after}`;
      transitions[key] = (transitions[key] ?? 0) + 1;
      if (isWeaker(before, after))
        weaker.push({ command: raw, harnessPath, before, after });
      else if (RANK[after] > RANK[before]) {
        stronger.push({ command: raw, harnessPath, before, after });
      }
    }
  }
  return { weaker, stronger, transitions };
}

export async function runDifferential({ tag, corpus, generate = 0, seed = 1 }) {
  const base = extractBase(tag);
  const world = makeHookWorld();
  try {
    const judgeBase = await createJudge(base.root, world);
    const judgeCurrent = await createJudge(repoRoot, world);
    const generated = generateCommands({ seed, count: generate });
    const commands = [...new Set([...corpus, ...generated])];
    return {
      commands: commands.length,
      generated: generated.length,
      ...replay({ commands, judgeBase, judgeCurrent, world }),
    };
  } finally {
    world.cleanup();
    base.cleanup();
  }
}

function parseArgs(argv) {
  const options = { base: "v0.2.1", generate: 0, seed: 1, corpus: corpusFile };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--base") options.base = value;
    else if (flag === "--generate") options.generate = Number(value);
    else if (flag === "--seed") options.seed = Number(value);
    else if (flag === "--corpus") options.corpus = resolve(value);
    else if (flag === "--compact") options.compact = resolve(value);
    else if (flag === "--out") options.out = resolve(value);
    else continue;
    index += 1;
  }
  return options;
}

function show(entry) {
  return `  ${entry.harnessPath} ${entry.before}->${entry.after}  ${JSON.stringify(entry.command)}`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.compact) {
    const count = compactCorpus(options.compact, options.out ?? corpusFile);
    process.stdout.write(`corpus: ${count} commands\n`);
    return 0;
  }
  if (!tagAvailable(options.base)) {
    process.stderr.write(`base tag ${options.base} is not available\n`);
    return 2;
  }
  if (!existsSync(options.corpus)) {
    process.stderr.write(`corpus ${options.corpus} is missing\n`);
    return 2;
  }
  const result = await runDifferential({
    tag: options.base,
    corpus: loadCorpus(options.corpus),
    generate: options.generate,
    seed: options.seed,
  });
  process.stdout.write(
    `base ${options.base}: ${result.commands} commands (${result.generated} generated, seed ${options.seed}) x ${HARNESS_PATHS.length} paths\n`,
  );
  for (const [key, count] of Object.entries(result.transitions).sort()) {
    process.stdout.write(`${key.padEnd(40)} ${count}\n`);
  }
  process.stdout.write(`new catches: ${result.stronger.length}\n`);
  for (const entry of result.stronger.slice(0, 10))
    process.stdout.write(`${show(entry)}\n`);
  process.stdout.write(`weaker: ${result.weaker.length}\n`);
  for (const entry of result.weaker.slice(0, 50))
    process.stdout.write(`${show(entry)}\n`);
  return result.weaker.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
