<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
  <img src="docs/brand/logo-light.svg" alt="ManguitoDev" width="160">
</picture>

**An agent team for Claude Code and Antigravity: roles, a plan-first workflow, a shell guard and shared memory for a folder of repos.**

[![Release](https://img.shields.io/github/v/release/ManguitoDeveloper/manguito-code-agency)](https://github.com/ManguitoDeveloper/manguito-code-agency/releases)
[![Licence](https://img.shields.io/github/license/ManguitoDeveloper/manguito-code-agency)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2022-339933)](https://nodejs.org)
[![CI](https://img.shields.io/github/actions/workflow/status/ManguitoDeveloper/manguito-code-agency/ci.yml?branch=main)](https://github.com/ManguitoDeveloper/manguito-code-agency/actions/workflows/ci.yml)

</div>

It is for people who run Claude Code or Antigravity over a folder that holds several repos. One shared engine serves every workspace, and each workspace gets one `.agents/` folder. Open a session from that folder and the agent gets a crew, a workflow, guards and memory. v1 targets Claude Code and Antigravity. See [docs/harnesses.md](docs/harnesses.md).

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Update and uninstall](#update-and-uninstall)
- [Platforms](#platforms)
- [Reference](#reference)
  - [Commands](#commands)
  - [Slash commands](#slash-commands)
  - [Your own commands](#your-own-commands)
  - [Commit messages](#commit-messages)
  - [Configuration](#configuration)
  - [Permissions](#permissions)
  - [Doctor checks](#doctor-checks)
  - [Roles, skills and hooks](#roles-skills-and-hooks)
  - [The engine](#the-engine)
  - [Workspace layout](#workspace-layout)
  - [Models on Antigravity](#models-on-antigravity)
  - [CLI output](#cli-output)
  - [Update behaviour](#update-behaviour)
- [Develop and test](#develop-and-test)
- [Credits](#credits)
- [Licence](#licence)

## Features

- **16 roles.** A core eight plus add-ons the planner assigns when a step needs them; cheap ones handle search and docs.
- **23 skills**, all prefixed `agency-`, plus third-party skills picked by your stack. Six are commands you start yourself (see [Slash commands](#slash-commands)). Third-party installs are always asked first.
- **A plan-first workflow** with review and test loops. The lead asks for plan approval in the harness's question tool (one tab per open question, then Approve, Revise or Not yet).
- **A shell guard** and hooks that enforce the hard rules: plan gate, comment gate, guard, idle-chat guard, checklist gate, commit-message gate and the owner-ask record.
- **Default permissions**, asked once: a short list of read and check commands the agent runs without asking.
- **Shared markdown memory**, no services.
- **Token-lean:** one stable always-on file, short skill descriptions, silent hooks.
- **Nothing written inside your repos.**

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/how-it-works-dark.svg">
  <img src="docs/diagrams/how-it-works-light.svg" alt="The engine is linked into each workspace .agents/ folder, which the sync command compiles into harness files and hooks." width="664">
</picture>

<details>
<summary>Text version</summary>

```
engine (once per machine)
  ~/Documents/Projects/.manguito-code-agency
        |  links (or copies)
        v
workspace .agents/        core, skills, overlay, memory, state
        |  compiled by `agency.mjs sync`
        v
harness files             AGENTS.md, CLAUDE.md, .claude/, Antigravity agents
        |
        v
hooks                     plan gate, comment gate, guard, idle-chat guard, checklist gate, commit-message gate, owner-ask record
```

</details>

Every workspace links to the one engine, so one `upgrade` updates them all. Rules compile into one stable `AGENTS.md` block under a 12,000 byte budget. Files the kit does not own are skipped and reported, never replaced. A second `init` with the same inputs changes nothing.

## Requirements

- Node 22 or newer (`mca` checks it).
- Claude Code 2.1.139 or newer for the hooks the kit writes (`doctor` checks it). From 2.1.295 the kit marks the guard hook `onFailure: "block"`, so a guard that times out or crashes blocks the call instead of letting it through.
- `git`, for third-party skills. Without it the engine and workspaces still install and the skill checks are skipped.
- A workspace folder that is not a git repo and holds your repos as children.

## Quick start

Open a session from the workspace folder. All lines use release `v0.2.3`.

1. Run the installer in that folder. It shows the plan and asks before it applies anything. Add `--dry-run` to see the plan without writing anything.

   ```sh
   npx -y github:ManguitoDeveloper/manguito-code-agency#v0.2.3 init
   ```

2. Check the install. `mca` is not on your PATH after the install: `init` ends by printing the exact command that runs the kit CLI (`node <engine>/current/bin/mca.mjs <command>`); the npx line above with the command added works too. Run it with `status` (workspace, engine, version, harnesses, links) and `doctor` (one line per health check).
3. Open your next session from the workspace folder.

`init` ends with a note on which model to run the lead on in Antigravity.

Other ways to install. Paste this into an agent: it checks the folder, shows the plan, and asks before it applies anything.

```
Read https://raw.githubusercontent.com/ManguitoDeveloper/manguito-code-agency/v0.2.3/INSTALL.md and follow it to set up this workspace.
```

Or use `install.sh`: it checks Node 22+, refuses to run inside a git work tree, then runs the npx command above. Flags pass through: `... | sh -s -- --dry-run`.

```sh
curl -fsSL https://raw.githubusercontent.com/ManguitoDeveloper/manguito-code-agency/v0.2.3/install.sh | sh
```

See [INSTALL.md](INSTALL.md) for the full guide.

## Update and uninstall

Update:

```sh
npx -y github:ManguitoDeveloper/manguito-code-agency#v0.2.3 update
```

`mca update` is one command: it moves the engine to this release, re-syncs the workspaces that point at it, then checks the third-party skills of the current workspace and offers any new default skill and any new skill that fits a stack found in your repos (for example the design skills for a web or app repo). Each install asks first and shows the source and license. Flags: `--all` (the skills of every registered workspace, not only this one), `--yes` (accept every question; leave it out when you want to be asked). Outside a terminal every question is answered no and the command says so; rerun with `--yes` to accept. In a terminal, a skill update or a new skill offer is asked as `[y/N/a]`: answer `a` (or `all`) to accept the rest of that kind for the run, `--all` workspaces included; the remaining ones print `<question> yes (all)`. An `a` on a skill update covers only skill updates, and an `a` on a new skill offer covers only new skill offers. An offer for a pin that comes from a sealed `kit.json` never takes `a`. Every other question (pins, permissions, the plan, an engine switch, a key rotation, uninstall) stays `[y/N]` and is asked one by one. `--yes` and the non-interactive answer are unchanged. Permissions are asked here too, once, while unanswered (see [Permissions](#permissions)). With the curl path: `curl -fsSL .../install.sh | sh -s -- update --yes`, because stdin is the pipe and the command cannot ask; without `--yes` it installs no skill. The rest is under [Update behaviour](#update-behaviour).

Uninstall:

```sh
npx -y github:ManguitoDeveloper/manguito-code-agency#v0.2.3 uninstall
```

It removes links, generated agents, the kit's blocks and keys, the allow rules it added, and `permissions.defaults` in `kit.json` when the kit wrote it (a value you set by hand stays), and restores what it replaced. Edited files, `kit.json`, `overlay/`, `state/` and `memory/` stay. `--purge` removes `state/` and `memory/` too. `--remove-engine` removes the shared engine. The diagram-design style choice (the `.diagram-design` marker in the workspace and the profiles under `~/.diagram-design/`) stays: it is the skill's own file, not the kit's.

## Platforms

- macOS, Linux and Windows are tested in CI on every push.
- Windows uses copies instead of links in the workspace, and the engine's `current` pointer is a junction, so no Developer Mode or elevated shell is needed. The CI runs are the only Windows testing so far; nobody has used it by hand. Antigravity on Windows is unverified.
- On Windows, third-party skills are not linked into `.claude/skills/`, so Claude Code does not see them; Antigravity does. Copies come in the next release.
- `install.sh` is POSIX `sh` and needs a POSIX shell. On Windows use the npx line, or paste the INSTALL.md line into an agent.

## Reference

### Commands

`mca` is the installer CLI, and it is not on your PATH. Run it with the npx line from [Quick start](#quick-start) (add the command after the tag), or with `node <engine>/current/bin/mca.mjs <command>`, the line `init` prints. The table lists the commands by name.

| Command                                               | Does                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mca init`                                            | Install or refresh the workspace. Flags: `--dry-run`, `--yes`, `--copy`, `--harness`, `--engine`, `--workspace`, `--allow-few-repos`, `--no-third-party`, `--force`, `--trust-kit-json`, `--permissions on\|off`, `--no-permissions`                                                                                                                                                                   |
| `mca upgrade [--rollback [--yes]]`                    | Move the engine to this release and re-sync workspaces; `--rollback` names the target version and asks first. Rolling back to a release before 0.2.3 removes the kit's allow rules from `.claude/settings.json`                                                                                                                                                                                        |
| `mca update [--all] [--yes]`                          | Upgrade the engine, re-sync workspaces, update the skills of this workspace (`--all`: every workspace) and offer new default and stack skills. Skill updates and new skill offers take `a` for the rest of the run; asks about permissions while unanswered; installs or removes impeccable's program to match the consent answer. Offline, it updates the engine and skips the skill checks           |
| `mca uninstall`                                       | Remove the kit from the workspace. Flags: `--yes`, `--force`, `--purge`, `--remove-engine`, `--engine`                                                                                                                                                                                                                                                                                                 |
| `mca status`                                          | Workspace, engine, version, harnesses, links                                                                                                                                                                                                                                                                                                                                                           |
| `mca doctor`                                          | Health checks, one line each; `default-skills` and `stack-skills` warn when a skill is not installed, and say so when its folder exists but the kit did not install it (run `mca update`, move it aside, or `mca skills remove <name>`). New in 0.2.3: `permissions`, `guard-timeout` and `impeccable-program` (see [Permissions](#permissions) and [docs/contracts.md](docs/contracts.md) section 15) |
| `mca connectors [list\|on\|off <name>]`               | Toggle MCP connectors                                                                                                                                                                                                                                                                                                                                                                                  |
| `mca skills list\|add\|update\|remove`                | Manage third-party skills. `remove <name>` also works on a catalog skill that is not installed: it turns the offer off for the workspace. `update` takes `a` like `mca update`. Flags: `--yes`, `--force` (overwrite local edits)                                                                                                                                                                      |
| `mca permissions [show [--antigravity] \| on \| off]` | `show` (the default) lists the allow rules the kit added, the ones you removed and how many of your own there are; `--antigravity` also prints the rules for Antigravity's settings. `on` and `off` write `permissions.defaults` in `kit.json` and re-sync. See [Permissions](#permissions)                                                                                                            |

In a terminal, `init`, `upgrade`, `update` and `skills` print numbered steps (`[3/8] Linking the core and skills...`) with a spinner, `init` and `status` open with a banner, and colour follows `NO_COLOR`. Outside a terminal (pipes, logs, CI) each step is one plain `[i/n] Label...` line, there is no banner, and `status` prints what it printed in 0.1.2. Old Windows consoles get an ASCII spinner and banner. See [docs/contracts.md](docs/contracts.md) section 16.

`node .agents/core/bin/agency.mjs` is the in-workspace tool. Any other `mca` command is forwarded to the engine's current copy of it, never to the workspace path. The push guard reads the command line only: it does not follow git aliases or a persistent `git config remote.<name>.push`.

| Command                                                                                              | Does                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agency.mjs sync`                                                                                    | Compile roles and rules into `AGENTS.md`, `CLAUDE.md` and the generated agents                                                                                                                                                                              |
| `agency.mjs doctor`                                                                                  | Workspace health checks, same lines as `mca doctor` minus the engine-only ones                                                                                                                                                                              |
| `agency.mjs hook --harness <id> --event <name>`                                                      | Run the hook gates for one harness event (wired into the generated settings)                                                                                                                                                                                |
| `agency.mjs gate comments --diff <repo> [base]`                                                      | List the comments and casts a branch adds in `<repo>`                                                                                                                                                                                                       |
| `agency.mjs report check <file\|folder>`                                                             | Prove a rendered report page needs no network (`<path>:<line> <rule>` per problem)                                                                                                                                                                          |
| `agency.mjs report open <file>`                                                                      | Open a report page in the default browser and print its `file://` link                                                                                                                                                                                      |
| `agency.mjs report embed <image>`                                                                    | Print an image from the workspace as a `data:` URI for a report page                                                                                                                                                                                        |
| `agency.mjs report inline <file>`                                                                    | Replace every `embed:<path>` image source in a report page with its `data:` URI                                                                                                                                                                             |
| `agency.mjs memory add\|update\|supersede\|list\|rebuild`                                            | Read and write the shared notes in `.agents/memory/`                                                                                                                                                                                                        |
| `agency.mjs consent impeccable [allow\|refuse\|clear] [--workspace <dir>]`                           | With no action, print the owner's impeccable answer: `allowed`, `refused` or `missing`. `allow`, `refuse` and `clear` write it, only from your own terminal (stdin and stdout must be a TTY) after you type `yes`                                           |
| `agency.mjs impeccable <verb>`                                                                       | Run impeccable's program through the kit wrapper; verbs `context`, `detect`, `signals`, `surface-brief`. Exit 0 or the launcher's own code, 1 refused or failed, 2 usage, 3 blocked (the output tried to save or send data)                                 |
| `agency.mjs see-ya list\|take <number\|slug> [--workspace <dir>]`                                    | `list` prints the resume pile, newest first. `take` moves one brief to `see-ya/taken/` and prints its new path; it takes a number or an exact listed slug only and exits 1 when none matches                                                                |
| `agency.mjs park list [--workspace <dir>]`                                                           | Print the parked ideas of every topic's `next-paths.md`, newest first: `<date> <topic> #<n>: <idea> [<release>]`. At most 20 lines, then `and <n> more`                                                                                                     |
| `agency.mjs asked <handoff\|cost\|park\|stop\|checkpoint\|draft\|ship> [--json] [--workspace <dir>]` | Say whether your latest message asked for that command. Prints `ok`, `refuse` or `warn` with the matched phrase; exit 1 on `refuse`, 2 on a bad intent. `warn` means `gates.ownerAsk` is off                                                                |
| `agency.mjs cost [--json]`                                                                           | Print what this chat used, by the lead and by each subagent, as tokens and an API-equivalent cost, then this chat's share of your local usage. Needs a Claude Code session id; without one it exits 1 and says so                                           |
| `agency.mjs git check <repo> --for checkpoint\|draft\|ship\|push [--base <branch>]`                  | Read-only checks before a git step: `branch`, `base`, `in-progress`, `remote`, `files`, `secrets`, `size`, `comments`, `messages`, `base-behind`. Prints `ok`, `warn` or `refuse` per check; exit 1 on any `refuse`. It never commits, pushes or calls `gh` |
| `agency.mjs git check <repo> --for commit --message-file <file>`                                     | Check one commit message against the repo's rules (see [Commit messages](#commit-messages)); exit 1 on a `refuse commit` line                                                                                                                               |
| `agency.mjs git redact <file>`                                                                       | Print a file from inside the workspace (at most 64 KiB, 200 lines of 200 characters) with every line that looks like a secret withheld. Used before a failing check goes into a PR body                                                                     |
| `agency.mjs test-slot -- <command...>`                                                               | Run one test command at a time per workspace across sessions                                                                                                                                                                                                |

### Slash commands

On Claude Code every skill is a slash command: type `/agency-<name>` and its arguments in the message box. On Antigravity type the same text in the message box, or name the skill. The kit reads the text of your message on both harnesses.

**Owner commands.** These six are yours to start.

| Command                | What it does                                                                                                                                                                   | Arguments           | Claude Code                                                 | Antigravity                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| `/agency-handoff`      | Writes a resume brief so a second chat can continue while this one keeps running. Stops nothing and adds nothing to the resume pile. The brief goes to `state/see-ya/handoff/` | `[slug]`            | Type `/agency-handoff [slug]`                               | Type it, or name the skill                                        |
| `/agency-cost`         | Shows what this chat used, by the lead and by each subagent, as tokens and an API-equivalent cost, plus this chat's share of your local usage                                  | none                | Type `/agency-cost`                                         | Not available: Antigravity keeps no usage record the kit can read |
| `/agency-park`         | Adds one row to a topic's `next-paths.md` so an idea is not lost. Starts no work and changes no plan                                                                           | `[<topic>:] <idea>` | Type `/agency-park [<topic>:] <idea>`                       | Type it, or name the skill                                        |
| `/agency-stop`         | Stops every running subagent and background job of this chat and marks their checklist rows `stopped`. The chat stays open and nothing goes to the resume pile                 | none                | Type `/agency-stop`                                         | Type it, or name the skill                                        |
| `/agency-see-ya`       | End-of-day save: stops running work, updates the topic's progress files and puts a resume brief on the pile. Plain words: "see ya", "pause for today", "write a resume brief"  | `[name]`            | Type `/agency-see-ya [name]` or say the words               | Type it, say the words, or name the skill                         |
| `/agency-good-morning` | Lists the resume pile and the parked ideas, takes the brief you pick off the pile and resumes from it. Plain words: "good morning"                                             | `[number\|slug]`    | Type `/agency-good-morning [number\|slug]` or say the words | Type it, say the words, or name the skill                         |

**Workflow commands.** Who starts them is in the third column.

| Command                  | Who              | What it does                                                                                                                                                  | Arguments                     | Plain words                                              | Claude Code                                               | Antigravity                               |
| ------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------- |
| `/agency-checkpoint`     | you              | Saves the step in progress as one local commit. Nothing is pushed and no pull request opens                                                                   | `[repo]`                      | "checkpoint", "make a checkpoint", "commit this locally" | Type `/agency-checkpoint [repo]`                          | Type it, say the words, or name the skill |
| `/agency-draft`          | you              | Commits, pushes and opens a draft pull request before your test, even when checks fail; failing checks are listed in the PR and no reviewer is requested      | `[repo...]`                   | "make a draft", "open a draft", "draft pr"               | Type `/agency-draft [repo...]`                            | Type it, say the words, or name the skill |
| `/agency-ship`           | you              | After your test: gate, commit, push and open the pull request. A red gate refuses. A repo in `rules.git.directBranchRepos` is pushed to its branch with no PR | `[repo...]`                   | "ship it", "push it", "open the PR"                      | Type `/agency-ship [repo...]`                             | Type it, say the words, or name the skill |
| `/agency-plan`           | you or the agent | Plans a requirement before any product code, then waits for your approval                                                                                     | the requirement               | none                                                     | Type `/agency-plan <requirement>`                         | Type it, or name the skill                |
| `/agency-review`         | you or the agent | Reviews a finished change in at most two rounds                                                                                                               | none                          | none                                                     | Type `/agency-review`                                     | Type it, or name the skill                |
| `/agency-review-motion`  | you or the agent | Reviews animation in a change                                                                                                                                 | none                          | none                                                     | Type `/agency-review-motion`                              | Type it, or name the skill                |
| `/agency-test`           | you or the agent | Runs the target repo's own validation, one run at a time                                                                                                      | none                          | none                                                     | Type `/agency-test`                                       | Type it, or name the skill                |
| `/agency-explore`        | you or the agent | Cheap read-only lookups: where something lives, which files a change touches                                                                                  | the question                  | none                                                     | Type `/agency-explore <question>`                         | Type it, or name the skill                |
| `/agency-memory`         | you or the agent | Reads and writes the shared workspace notes                                                                                                                   | none                          | none                                                     | Type `/agency-memory`                                     | Type it, or name the skill                |
| `/agency-human-plan`     | you or the agent | Writes the plain-language mirror of a plan under `state/human-plan/<topic>/`                                                                                  | `[topic]`                     | none                                                     | Type `/agency-human-plan [topic]`                         | Type it, or name the skill                |
| `/agency-markup`         | you or the agent | Turns marked-up screenshots into a numbered change table                                                                                                      | the batch                     | "markup", "fix these"                                    | Type `/agency-markup`                                     | Type it, or name the skill                |
| `/agency-accessibility`  | you or the agent | Audits a screen or component against WCAG 2.1 AA                                                                                                              | the target                    | none                                                     | Type `/agency-accessibility <target>`                     | Type it, or name the skill                |
| `/agency-visual-qa`      | you or the agent | Checks a UI change on the running app                                                                                                                         | none                          | none                                                     | Type `/agency-visual-qa`                                  | Type it, or name the skill                |
| `/agency-improve-design` | you or the agent | Improves the look of a screen, component or theme in numbered rounds                                                                                          | `<target>, <what to improve>` | none                                                     | Type `/agency-improve-design <target>, <what to improve>` | Type it, or name the skill                |
| `/agency-report`         | you or the agent | Turns a plan, brief or findings list into one offline HTML page                                                                                               | the source                    | none                                                     | Type `/agency-report`                                     | Type it, or name the skill                |
| `/agency-setup`          | you or the agent | Installs or repairs the kit in a workspace                                                                                                                    | none                          | none                                                     | Type `/agency-setup`                                      | Type it, or name the skill                |
| `/agency-doctor`         | you or the agent | Checks the kit install and fixes what is safe with your OK                                                                                                    | none                          | none                                                     | Type `/agency-doctor`                                     | Type it, or name the skill                |

- `/agency-handoff`, `/agency-cost`, `/agency-park` and `/agency-stop` carry `disable-model-invocation: true` in their frontmatter. Claude Code honours it: the agent cannot start them on its own. Whether Antigravity honours it is not verified, so it is not relied on.
- Those four and `/agency-checkpoint`, `/agency-draft` and `/agency-ship` also check your latest message first. The `ownerAsk` hook (`UserPromptSubmit` on Claude Code, `PreInvocation` on Antigravity) records at the start of each of your messages which of the seven you asked for, and the skill runs `agency.mjs asked <name>`. It refuses when the record is missing or the message did not ask for it. Words in a question, in quotes, in a `>` blockquote line, or in a subagent's result, a tool output or a plan line never count, and neither does anything on a line that starts with `/` unless it is `/agency-<name>`.
- A plain phrase counts only when it opens a sentence of your own message ("ok, ship it" counts; "don't ship it" does not). A slash command counts when it starts a line. Add your own words for `checkpoint`, `draft` and `ship` with `rules.git.askPhrases` (see [Configuration](#configuration)).
- The record lives in the hooks folder under your temp folder (`asked/`), per session and workspace, and is dropped by your next message that asks for none of them. It is a check against the agent's own mistakes, not a wall: an agent that can write to that folder can forge it. See [SECURITY.md](SECURITY.md).
- `/agency-cost` prices the tokens with `model-prices.json`, dated by its `asOf` field (the output says `prices as of <date>`); a model not in the table shows `?` and tokens only. Add or override a model with `costs.prices`. The usage limit percentage is not readable by scripts yet: Claude Code gives it only to a status line. So the `This chat:` line shows this chat's share of the usage found in your local transcripts (the current 5-hour window and the last 7 days), and the real limit needs `/usage`. Other devices and claude.ai also count toward your limits.
- A repo listed in `rules.git.directBranchRepos` ships straight to its current branch with `/agency-ship`, with no pull request. `/agency-draft` there makes a local commit only.

### Your own commands

A skill of your own becomes a command the same way the kit's do. Put it in a folder with a `SKILL.md`:

| Harness     | Workspace                        | Every workspace                           |
| ----------- | -------------------------------- | ----------------------------------------- |
| Claude Code | `.claude/skills/<name>/SKILL.md` | `~/.claude/skills/<name>/SKILL.md`        |
| Antigravity | `.agents/skills/<name>/SKILL.md` | `~/.gemini/config/skills/<name>/SKILL.md` |

To serve both harnesses from one copy, put it in `.agents/skills/<name>/` and link `.claude/skills/<name>` to `../../.agents/skills/<name>`, as the kit does for its own. Do not start a name with `agency-` (the kit's) or `mca-` (the kit's prefix from 0.3.0). A skill from another repository: `mca skills add <owner>/<repo>[/<path>]` (pinned to a commit, recorded, removed with `mca skills remove <name>`).

The kit never touches a skill folder it did not install:

- `listSkillNames` and `linkSpecs` (`src/installer/links.mjs`) build links only for the shipped folders that start with `agency-`.
- The retire loop in `src/installer/apply.mjs` removes only entries the lock records under `.agents/skills/agency-*` or `.claude/skills/agency-*` that the release no longer ships. A folder the lock does not record is never in its list.
- `installFetched` (`src/installer/skills.mjs`) skips an unrecorded folder with the same name as a third-party skill unless its files equal the pinned ones exactly; `removeInstalled` acts only on the files the lock records for that skill.
- `mca uninstall` (`src/installer/uninstall.mjs`) removes only the third-party skills the lock records.
- The guard's read-only list names `.agents/skills/agency-*/**` only (`gates.guard.readOnlyPaths`), so an agent can edit your own skills.

Claude Code reads a skill's frontmatter key `disable-model-invocation: true` to keep the agent from starting it. Antigravity is not known to.

### Commit messages

Commit messages follow the repo. The rules come from, in this order:

1. The repo's own commitlint config, strictly: the `commitlint` key in `package.json`, `.commitlintrc`, `.commitlintrc.json|yaml|yml|js|cjs|mjs|ts|cts`, or `commitlint.config.js|cjs|mjs|ts|cts|mts`.
2. Without one, the kit's template `.agents/core/templates/commitlint.json` (conventional commit types, header and body lines of at most 100 characters) plus your `rules.git.commitRules` overlay in `kit.json`. The template applies while `rules.git.conventionalCommits` is on.
3. Always, while `rules.git.noAiAttribution` is on: no `Co-Authored-By` trailer or "Generated with" line that names an AI tool.

`/agency-checkpoint`, `/agency-draft`, `/agency-ship` and every plain `git commit` an agent runs follow them. The `commitMessage` gate checks every `git commit` in a shell call (Claude Code Bash and PowerShell, Antigravity `run_command`) after the guard has judged it:

- **Blocks** a message that breaks a rule set to error, or that credits an AI tool. The reason names the rule and a fixed example.
- **Warns** on a rule set to warning.
- **Asks** when it cannot read the message: it comes from standard input, from a value built at run time, from an editor, or from an older commit (`-C`, `-c`); `-m` and `-F` are both given; a PowerShell here-string; the command is too long or is not checked within about 4 seconds; the template is unreadable. It also asks when the repo's config is code (a `.js` or `.ts` file, or a config it cannot follow) and no executable `commit-msg` hook is installed, because the gate never runs repo code. With a `commit-msg` hook installed the repo enforces its own rules.

Check a message before you commit it:

```sh
node .agents/core/bin/agency.mjs git check <repo> --for commit --message-file <file>
```

For a static config or the template it reads the rules itself. For a code config it runs the repo's own `node_modules/@commitlint/cli/cli.js` (20 seconds, no shell); when commitlint is not installed it warns. Exit 1 on a `refuse commit` line.

Turn the gate off with `gates.commitMessage.enabled: false` or `AGENCY_SKIP_COMMIT_MESSAGE=1`. A folder `kit.json` that turns it off, or sets `rules.git.commitRules`, is reviewed as a change that weakens a gate.

### Configuration

`.agents/kit.json` is seeded once and never overwritten. Unknown keys are kept. Run `node .agents/core/bin/agency.mjs sync` after editing it.

| Key                           | What it controls                                                                                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `harnesses`                   | which harnesses get generated files                                                                                                                                                                                                      |
| `tiers`, `efforts`            | model and effort per role tier, per harness (Antigravity has no effort)                                                                                                                                                                  |
| `tools`                       | concrete tool names per abstract tool                                                                                                                                                                                                    |
| `budget`                      | size limit of the `AGENTS.md` block                                                                                                                                                                                                      |
| `rules`                       | workflow lanes, human-plan mirror, React standards, git rules, memory                                                                                                                                                                    |
| `rules.git.pr`                | `reviewers`, `labels` (logins and labels for a ship), `base`, `baseByRepo` (repo folder to branch), `template` (a PR template path inside the repo)                                                                                      |
| `rules.git.directBranchRepos` | repo folder names that may commit and push straight to their current branch, protected or base included (never forced). Empty by default; any other repo refuses on a protected or base branch and offers `git switch -c <type>/<topic>` |
| `rules.git.askPhrases`        | extra plain words per command: `checkpoint`, `draft`, `ship` (up to 20 each, up to 6 words)                                                                                                                                              |
| `rules.git.commitRules`       | commitlint-style rules laid over the kit's template, for example `"header-max-length": [2, "always", 72]`                                                                                                                                |
| `costs.prices`                | per model id, USD per million tokens (all five of `input`, `output`, `cacheRead`, `cacheWrite5m`, `cacheWrite1h`, each 0 to 10000); overrides the shipped price table for `/agency-cost`                                                 |
| `replyShape`                  | the plain-language reply rule                                                                                                                                                                                                            |
| `gates`                       | plan, comments, guard, memory, notify, idle-chat, placement, checklist, ownerAsk, commitMessage                                                                                                                                          |
| `connectors`                  | MCP servers the workspace enables (browser one is off)                                                                                                                                                                                   |
| `links`                       | `symlink` or `copy`                                                                                                                                                                                                                      |
| `skills.thirdParty`           | auto-install on or off, extra catalog entries                                                                                                                                                                                            |
| `permissions`                 | `defaults`: `on` or `off`; absent means not answered yet                                                                                                                                                                                 |

`gates.ownerAsk` (skip: `AGENCY_SKIP_OWNER_ASK=1`) records your latest message so the seven commands that start work on your word can check it. Switched off, `agency.mjs asked` answers `warn` and each skill then requires the slash command itself. `gates.commitMessage` is described in [Commit messages](#commit-messages). A non-empty `rules.git.directBranchRepos`, any `rules.git.askPhrases` and `rules.git.commitRules` in a folder `kit.json` are reviewed as changes that weaken a gate.

`permissions.defaults` set to `on` lets the agent run a short list of read and check commands without asking, so the plan tags it `weakens a gate`. See [Permissions](#permissions).

Checklist rows use nine status words: `todo`, `running`, `done` (proof), `waiting` (on what), `failed` (cause, fix), `skipped` (why, who said), `replaced` (by what), `stopped` (what it left) and `cancelled`. A stopped step stays open until it is resumed or cancelled.

Every key, its type and its default are in [docs/contracts.md](docs/contracts.md).

To change a role or a rule for one workspace, put a file in `.agents/overlay/roles/<name>.md` (replaces the core role) or `.agents/overlay/rules/*.md` (added after the core rules).

### Permissions

Claude Code asks before it runs most shell commands. The kit can add a short list of read and check commands to `permissions.allow` in `.claude/settings.json`, so the agent runs them without asking. The kit asks once: at `init`, or at the next `mca update` while the answer is missing. The answer is stored as `permissions.defaults` in `kit.json`: `on`, `off`, or absent when not answered yet. The question is `[y/N]`.

- `mca init --permissions on|off` (or `--no-permissions`) answers it. `--permissions on` needs a terminal: outside one it exits 2 with `run it in your own terminal` and writes nothing. In a terminal, `--yes` with no stored answer is `on`. Outside a terminal, with or without `--yes`, it stays unanswered, the kit adds nothing and a note says `run mca permissions on in your own terminal`; `--permissions off` works anywhere. A `permissions.defaults: on` that came with the folder follows the same rule: with no terminal `init` removes it from `kit.json` (the answer stays unset) and prints the note; `--trust-kit-json` still trusts the rest of the folder.
- `mca permissions on|off` changes it later (`on` needs a terminal: outside one it exits 2 with `run mca permissions on in your own terminal`); `mca permissions show` lists what the kit added.
- The plan lists the rules by group, and per repo which scripts were left out and why.

| Group          | Added when                                                               | Rules                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kit`          | always                                                                   | `node .agents/core/bin/agency.mjs doctor`, `... report check *`, `... git check *`, `... asked *`, `... consent impeccable`                                                                                                                                                                                                                                                                                                                           |
| `web-search`   | always                                                                   | the `WebSearch` tool                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `github-read`  | a repo has a github.com remote                                           | `gh pr view\|list\|diff\|checks *`, `gh run view\|list *`, `gh issue view\|list *`, `gh repo view *`                                                                                                                                                                                                                                                                                                                                                  |
| `gate-scripts` | a repo has a `packageManager` field or a pnpm, npm, yarn or bun lockfile | the scripts `lint`, `format:check`, `typecheck`, `type-check`, `check-types`, `test`, `test:unit`, `validate` and `knip` that the repo defines: `<pm> run <s>` and `<pm> run <s> *` for pnpm, yarn and bun; exactly `npm run <s>` and `npm test` for npm (no wildcard: npm takes `--prefix` and `--script-shell`). Only pnpm refuses a same-name bin when the script is missing; `yarn run` and `bun run` may fall back to a bin or file of that name |
| `ecosystems`   | a repo has `pyproject.toml`, `go.mod` or `Cargo.toml`                    | exact commands only: `pytest`, `python -m pytest`, `ruff check`, `ruff format --check`, `mypy .`; `go test ./...`, `go vet ./...`; `cargo test`, `cargo check`, `cargo clippy`, `cargo fmt --check`                                                                                                                                                                                                                                                   |

A script is left out when its body, or a script it calls (up to 5 deep), holds a word such as `push`, `publish`, `deploy`, `migrate`, `curl`, `docker`, `git`, `gh`, `ssh` or `sudo`, calls a runner such as `turbo`, `nx` or `concurrently`, or runs scripts in other packages. The full lists are in `payload/core/permissions.json`. Rules are per package manager: when one repo screens a script, the rule is dropped for every repo on that manager. On Windows each rule is also written as a `PowerShell(...)` rule. The kit never allows a bare `Bash`, an interpreter, `npx`, `git *` or `gh *`.

Undo it with `mca permissions off` or `mca uninstall`: both remove the rules the kit added and leave yours. A rule you delete by hand is never added again; `mca permissions show` lists it. Claude Code applies project allow rules only after you accept its folder trust prompt for the workspace. Antigravity keeps its allow rules in its own settings, so the kit never writes them: `init`, `update` and `mca permissions show --antigravity` print the lines to add (`command(<prefix>)`, and `command(regex:...)` on Windows and for exact commands).

`mca doctor` reports `permissions` (on with the rule count and groups, off, not answered, a script that is now screened, a rule not in `settings.json` yet, or a Claude Code older than 2.1.295 while rules are on) and `guard-timeout`.

### Doctor checks

`mca doctor` prints one line per check (`OK`, `WARN` or `FAIL`) and exits 1 on any `FAIL`. `node .agents/core/bin/agency.mjs doctor` runs the workspace checks only. Every id:

| Id                                                                                  | Checks                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine`, `lock-signature`, `engine-drift`, `engine-location`, `engine-permissions` | the engine: version, signed lock, files against `MANIFEST.json`, its folder and who may write it (engine checks, `mca doctor` only)                                                                                                                                                           |
| `inputs-sealed`                                                                     | the folder's own inputs were reviewed at the last `init`; otherwise hooks run guard-only until you run `mca init`                                                                                                                                                                             |
| `workspace-version`, `core`, `links`, `generated`                                   | the workspace is on the engine's version, `.agents/core` is the engine's core, links and copies are in place, generated files match the lock                                                                                                                                                  |
| `agents-md`, `claude-import`, `budget`                                              | `AGENTS.md` has its managed block and stays inside the byte budget; `CLAUDE.md` imports `@AGENTS.md`                                                                                                                                                                                          |
| `git`, `harnesses`                                                                  | the workspace is outside any git work tree; the enabled harnesses are found                                                                                                                                                                                                                   |
| `hooks-claude`, `hooks-antigravity`                                                 | the kit's hook entries are in `.claude/settings.json` and `.agents/hooks.json`                                                                                                                                                                                                                |
| `auto-memory`, `memory`                                                             | Claude auto memory is off; the memory folder is healthy (index older than its entries, stale `.lock`)                                                                                                                                                                                         |
| `connectors`, `connectors-outside`                                                  | enabled connectors are wired and disabled ones are not listed; user-level connectors are reported only                                                                                                                                                                                        |
| `claude-version`, `guard-timeout`                                                   | Claude Code is 2.1.139 or newer; the guard hook blocks on failure (`OK` when it does, or Claude Code is older than 2.1.295 and a timeout lets the call continue; `WARN` when Claude Code supports it and the entry lacks `onFailure: "block"`: run `mca update`)                              |
| `antigravity-models`, `antigravity-role-names`, `antigravity-tools`                 | with Antigravity enabled: a `tiers.antigravity` value outside `inherit`, `flash_lite`, `flash`, `pro` is a `FAIL` (`WARN` while it is still the 0.1.x default: `mca upgrade`); an overlay role with a reserved name is a `FAIL`; a `tools.antigravity` name the kit does not know is a `WARN` |
| `default-skills`, `stack-skills`                                                    | `WARN` when a skill is not installed, and says so when its folder exists but the kit did not install it: run `mca update`, move it aside, or `mca skills remove <name>` (works even when the skill was never installed)                                                                       |
| `permissions`                                                                       | `OK` off, or on with the rule count and groups; `WARN` for an absent answer, a script that is now screened, a rule not in `settings.json` yet, or a Claude Code older than 2.1.295 while rules are on                                                                                         |
| `impeccable-program`                                                                | consent and the installed program agree; otherwise run `mca update`                                                                                                                                                                                                                           |

The rules for each check are in [docs/contracts.md](docs/contracts.md) section 15.

### Roles, skills and hooks

- **16 roles.** 8 are the core crew: `planner`, `explorer`, `doc-writer`, `feature-engineer`, `devops-engineer`, `qa-engineer`, `code-reviewer`, `security-auditor`. 8 are add-ons: `web-checker`, `device-checker`, `api-engineer`, `db-engineer`, `ui-design-specialist`, `data-engineer`, `motion-reviewer`, `data-ops-engineer`.
- **23 skills**, all prefixed `agency-`: `plan`, `review`, `review-motion`, `test`, `explore`, `checkpoint`, `draft`, `ship`, `memory`, `human-plan`, `markup`, `accessibility`, `visual-qa`, `improve-design`, `report`, `setup`, `doctor`, `see-ya`, `good-morning`, `handoff`, `cost`, `park`, `stop`. The table in [Slash commands](#slash-commands) says what each does and who starts it. `see-ya` saves a chat at the end of the day: it stops running work, updates the topic's progress files and writes a short resume brief to the pile in `.agents/state/see-ya/`. `good-morning` lists the pile, takes the brief you pick off it and resumes from it in a fresh chat. `handoff` writes a brief for a second chat while this one keeps running, and `park` saves an idea to a topic's `next-paths.md`. `checkpoint` commits locally, `draft` opens a draft pull request, and `ship` pushes and opens the pull request after your test. `improve-design` runs a look-and-feel pass in numbered rounds: references, design skills by stack, before and after captures, a critique score, review, gate and your check. `report` also draws a `rounds` page that shows each round's captures side by side.
- **Rules**: workflow, coding standards, git, reply shape, memory.
- **Hooks** that enforce the hard rules: plan gate, comment gate, guard, commit-message gate, idle-chat guard, checklist gate and the owner-ask record. The commit-message gate checks every `git commit` against the repo's commitlint rules or the kit's (see [Commit messages](#commit-messages)). The owner-ask record keeps the agent from starting the commands that are yours (see [Slash commands](#slash-commands)). The idle-chat guard holds one prompt when a long chat has been idle past the cache window, so you choose between sending it, compacting, or a new chat. The checklist gate holds the end of a turn once when files changed but an open human-plan `CHECKLIST.md` was not updated. It also holds it, while the checklist is unsaved this turn, when a subagent finished, you answered a question in the question tool, or you used a status word (`skip`, `skipped`, `ship`, `accept`, `approved`, `drop`, `cancel`, `pause`, `stop`, `done`, `replace`). It only warns when a `Done: n of m` line disagrees with the rows, or when rows are still open under a section that says released or shipped. The gate reads the session transcript's tool results and your last message for this, with a size cap and a time limit.

### The engine

The engine holds the roles, rules, skills and compiler. It lives once per machine, and every workspace links to it, so one `upgrade` updates them all.

| Order | Source                                       |
| ----- | -------------------------------------------- |
| 1     | `--engine <dir>`                             |
| 2     | env `MCA_ENGINE_HOME`                        |
| 3     | `~/Documents/Projects/.manguito-code-agency` |

`kit.json` alone never selects an engine other than the default: a custom engine must come from `--engine` or `MCA_ENGINE_HOME`, otherwise the command stops with `ENGINE_UNTRUSTED`. If the default's parent folder does not exist, the installer stops and asks for `--engine` or `MCA_ENGINE_HOME`. It never creates home folders. The engine keeps the last 3 versions for rollback.

### Workspace layout

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/workspace-layout-dark.svg">
  <img src="docs/diagrams/workspace-layout-light.svg" alt="A workspace folder holds AGENTS.md, CLAUDE.md, .claude/ and one .agents/ folder with settings, links to the engine, overlay, generated agents, memory and state." width="808">
</picture>

<details>
<summary>Text version</summary>

```
my-workspace/                 (not a git repo)
  AGENTS.md  CLAUDE.md        (kit block inside, your text kept)
  .claude/agents/  .claude/skills/  .claude/settings.json
  .agents/
    kit.json                  your settings, written once
    kit.lock.json             what the kit wrote
    core/                     link to the engine
    skills/agency-*/          links to the engine
    overlay/rules/  overlay/roles/   your additions
    agents/                   generated Antigravity agents
    memory/                   shared notes
    state/
      plans/  plans/reference/
      human-plan/<topic>/
      reports/  docs/
      references/<topic>/
      scripts/
      see-ya/                 resume pile, created by the first save
        handoff/              handoff briefs, never on the pile
      ship/<repo>/            commit message, PR title and body, written by the git skills
```

</details>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/state-layout-dark.svg">
  <img src="docs/diagrams/state-layout-light.svg" alt="The state folder holds plans, human-plan topics, reports, docs, references, scripts, the see-ya resume pile with its handoff briefs, and the ship files per repo." width="628">
</picture>

<details>
<summary>Text version</summary>

```
state/
  plans/  plans/reference/
  human-plan/<topic>/
  reports/  docs/
  references/<topic>/
  scripts/
  see-ya/                 resume pile, created by the first save
    handoff/              handoff briefs, never on the pile
  ship/<repo>/            commit message, PR title and body, written by the git skills
```

</details>

`state/` is read and written by every agent and both harnesses. `state/see-ya/<YYYY-MM-DD-HHMM>-<slug>.md` holds one saved chat each; a brief taken off the pile moves to `state/see-ya/taken/`. The folder is never seeded, and `upgrade` never touches it. `state/see-ya/handoff/<YYYY-MM-DD-HHMM>-<slug>.md` holds the briefs `/agency-handoff` writes; they are never on the pile and `/agency-good-morning` cannot take them. `state/ship/<repo>/` holds the files the checkpoint, draft and ship skills write per repo (`COMMIT_MSG`, `PR_TITLE`, `PR_BODY.md`, `CHECKS.txt`): messages and bodies reach git and `gh` only through files. One kebab-case topic name is used across plans, human-plan and references. Agents open only the files they are pointed to. `upgrade` and `uninstall` never touch `state/` or `memory/`.

Your repos are never written. Files the kit does not own are skipped and reported, never replaced. A second `init` with the same inputs changes nothing.

### Models on Antigravity

Antigravity accepts only the model aliases `inherit`, `flash_lite`, `flash` and `pro`. The kit writes `inherit` for the deep and standard roles, so they run on the model of your lead session (run the lead on Gemini 4 Neon), and `flash` for the four fast-tier roles (`explorer`, `doc-writer`, `device-checker`, `web-checker`). It writes no effort: Antigravity subagents follow the lead's effort. `planner` and `security-auditor` are also listed in the agent picker, so you can open one as its own session on another model: `agy --agent planner --model <id from agy models>` (Carbon, Claude Opus). An overlay role named `self`, `browser`, `research`, `deepagent` or `review-agent` is refused. `mca upgrade` moves a workspace that still has the 0.1.x tiers to this default and keeps any value you edited. `mca doctor` checks the models, the role names and the tool names. Details: [docs/contracts.md](docs/contracts.md) section 4.

### CLI output

In a terminal, `init`, `upgrade`, `update` and `skills` print numbered steps (`[3/8] Linking the core and skills...`) with a spinner, `init` and `status` open with a banner, and colour follows `NO_COLOR`. Outside a terminal (pipes, logs, CI) each step is one plain `[i/n] Label...` line, there is no banner, and `status` prints what it printed in 0.1.2. Old Windows consoles get an ASCII spinner and banner. See [docs/contracts.md](docs/contracts.md) section 16.

### Update behaviour

- With no network or no `git`, the engine and workspaces still update and the skill checks are skipped with a note.
- The step counter knows the engine step and every registered workspace up front; skill steps are added once the skills to check are known, so an `update` total can grow after the sync steps.
- If a folder with the name of a skill the kit would install already exists and the kit did not install it, `update` re-records it when it equals the pinned files exactly (it removes it, writes it again from the pinned files and records it); otherwise it skips it, names it, and tells you to move it aside or run `mca skills remove <name>` to keep yours.
- When the workspace `update` runs in did not sync, it says why: not registered with this engine, not a kit workspace, or the sync's own reason; the fix is `mca init` there.
- `mca upgrade` is the offline form: it never fetches skills, and it prints `New default skill <name>; run mca update there` (or `New skill for your stack <name>; ...`) when a workspace lacks one.
- `mca upgrade --rollback` goes back one version; `update` has no rollback.

## Develop and test

```sh
pnpm install
pnpm validate
```

`pnpm validate` runs eslint, the prettier check and the `node --test` suites. `pnpm genericity:history` must be clean before any push.

Installing a local checkout into your everyday engine replaces its lock key and clears its workspace list on every edit, because each edited build is a version no release vouches for. Point local checkouts at a separate engine instead:

```sh
export MCA_ENGINE_HOME=/path/to/dev-engine
node bin/mca.mjs init
```

See [AGENTS.md](AGENTS.md). Coming from a hand-made `.claude/` setup: [docs/UPGRADING-FROM-CLAUDE-AGENTS-SETUP.md](docs/UPGRADING-FROM-CLAUDE-AGENTS-SETUP.md).

## Credits

Third-party skills are never bundled. The kit keeps a catalog of exact commits. `diagram-design` is a default skill: it installs in every workspace; the others only where their stack is found. `mca update` offers the ones added in a later release. The dry run lists each one with its source and license first. Skip them with `--no-third-party`, or turn them off in `kit.json`.

| Skills                                                                                                                       | Source                                                                                | License    |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------- |
| `review-animations`, `animation-performance`, `animate`, `animate-expo`, `gestures`, `emil-design-eng`, `improve-animations` | [emilkowalski/skills](https://github.com/emilkowalski/skills)                         | MIT        |
| `impeccable`                                                                                                                 | [pbakaus/impeccable](https://github.com/pbakaus/impeccable)                           | Apache-2.0 |
| `design-taste-frontend-v1` (web only)                                                                                        | [Leonxlnx/taste-skill-classics](https://github.com/Leonxlnx/taste-skill-classics)     | MIT        |
| `diagram-design` (bundles MIT icon sets and CC0 icon sets)                                                                   | [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design)       | MIT        |
| `vercel-react-native-skills`                                                                                                 | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills)               | MIT        |
| `react-native-best-practices`                                                                                                | [callstackincubator/agent-skills](https://github.com/callstackincubator/agent-skills) | MIT        |

To opt out of a default or stack skill, run `mca skills remove <name>` (for example `diagram-design`); the kit then stops offering it in that workspace. `design-taste-frontend-v1` pushes opinionated defaults for web design; remove it the same way if you do not want them. The core skill `agency-report` uses `diagram-design` to draw report pages, and writes them without graphics when it is missing.

`impeccable` ships a program under `scripts/` that downloads a binary, can upload reports when the machine was ever signed in to it, and sends telemetry. The kit installs that folder only after you allow it, in your own terminal: `node .agents/core/bin/agency.mjs consent impeccable allow` (it needs a typed `yes`), then `mca update`. Until then the skill's `reference/*.md` files are all an agent reads. `refuse` or `clear` plus `mca update` removes the program again. Agents run it only through `agency.mjs impeccable <verb>`. `mca doctor` reports `impeccable-program`.

Thanks to their authors. Each skill keeps its own license.

## Licence

MIT, ManguitoDeveloper. See [SECURITY.md](SECURITY.md) for how to report a vulnerability and the known limitations.
