import { basename } from "node:path";
import { describeFindings, evaluateMessage } from "../../git/commit-rules.mjs";
import {
  commitHookInstalled,
  findRepoRoot,
  loadCommitConfig,
} from "../../git/commit-config.mjs";
import { findCommits } from "../commit-args.mjs";
import { MAX_COMMAND_LENGTH } from "../heredoc.mjs";
import { joinedReadings } from "../shell.mjs";

const HARD_MS = 4200;
const SLICE_MS = 400;
const MAX_ASKS = 3;
const RANK = { warn: 1, ask: 2, block: 3 };
const HOW =
  "Run `node .agents/core/bin/agency.mjs git check <repo> --for commit --message-file <file>`, then `git commit -F <file>`.";

class Timeout extends Error {}

function verdict(action, message) {
  return { action, message };
}

function codeConfigAsk(config, repoDir) {
  const repo = basename(repoDir);
  return verdict(
    "ask",
    `Commit message: ${repo}'s commitlint config is code (${config.file}) and no commit-msg hook will run it. Run \`node .agents/core/bin/agency.mjs git check ${repo} --for commit --message-file <file>\` first.`,
  );
}

function judge(commit, ctx) {
  const repoDir = findRepoRoot(commit.folder);
  if (repoDir === null) return null;
  const config = loadCommitConfig({
    repoDir,
    kit: ctx.kit,
    coreDir: ctx.coreDir,
  });
  if (config.kind === "unreadable") {
    return verdict(
      "ask",
      "Commit message: the kit's commit template could not be read. Check the install with `mca doctor`.",
    );
  }
  const rules = config.kind === "code" ? null : config.rules;
  const result = evaluateMessage(commit.message, {
    rules,
    defaultIgnores: config.defaultIgnores,
    noAi: config.noAi,
  });
  const blocking = result.findings.filter((finding) => finding.level === 2);
  const source = config.label;
  if (blocking.length > 0) {
    const shown = { ...result, findings: blocking };
    return verdict(
      "block",
      describeFindings(commit.message, shown, { rules, source }),
    );
  }
  if (config.kind === "code" && !commitHookInstalled(repoDir)) {
    return codeConfigAsk(config, repoDir);
  }
  if (result.findings.length > 0) {
    return verdict(
      "warn",
      describeFindings(commit.message, result, { rules, source }),
    );
  }
  return null;
}

function strictest(verdicts) {
  const present = verdicts.filter((item) => item !== null);
  if (present.length === 0) return null;
  const top = Math.max(...present.map((item) => RANK[item.action]));
  const action = Object.keys(RANK).find((name) => RANK[name] === top);
  const same = present.filter((item) => item.action === action);
  return verdict(
    action,
    [...new Set(same.map((item) => item.message))].join("\n"),
  );
}

export const commitMessage = {
  key: "commitMessage",
  events: ["pre-tool"],
  run(event, ctx) {
    if (event.tool !== "shell") return null;
    const lower = joinedReadings(event.command).join("\n").toLowerCase();
    if (!lower.includes("commit") || !lower.includes("git")) return null;
    const started = ctx.started ?? Date.now();
    const limit = started + HARD_MS;
    const now = Date.now();
    const late = verdict(
      "ask",
      `Commit message not checked in time; confirm by hand. ${HOW}`,
    );
    if (now >= limit) return late;
    if (event.command.length > MAX_COMMAND_LENGTH) {
      return verdict(
        "ask",
        `Commit message: this command is too long to read. ${HOW}`,
      );
    }
    const deadline = Math.min(limit, now + SLICE_MS);
    const tick = () => {
      if (Date.now() > deadline) throw new Timeout();
    };
    try {
      const found = findCommits(event.command, {
        dialect: event.shellDialect,
        cwd: event.cwd || ctx.workspace,
        home: ctx.homedir,
        tick,
      });
      const asks = found.asks
        .slice(0, MAX_ASKS)
        .map((message) => verdict("ask", message));
      const judged = found.commits.map((commit) => {
        tick();
        return judge(commit, ctx);
      });
      tick();
      return strictest([...asks, ...judged]);
    } catch (error) {
      if (error instanceof Timeout) return late;
      return verdict(
        "ask",
        `Commit message could not be checked (unexpected input). ${HOW}`,
      );
    }
  },
};
