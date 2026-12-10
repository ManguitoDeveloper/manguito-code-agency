# manguito-code-agency

An agent team kit for coding workspaces: one shared engine, one `.agents/` folder per workspace.

It is for people who run Claude Code or Antigravity over a folder that holds several repos. Open a session from that folder and the agent gets:

- a crew of roles (15: a core seven plus add-ons the planner assigns when a step needs them);
- a plan-first workflow with review and test loops, where the lead asks for plan approval in the harness's question tool (one tab per open question, then Approve, Revise or Not yet);
- shared markdown memory, no services;
- a token-lean setup: one stable always-on file, short skill descriptions, silent hooks;
- nothing written inside your repos.

v1 targets Claude Code and Antigravity. See [docs/harnesses.md](docs/harnesses.md).

## Quick start

Open a session from the workspace folder (a plain folder that holds your repos, not a repo itself). Pick one path. All use release `v0.2.1`.

1. **Paste into an agent (recommended).** The agent checks the folder, shows the plan, and asks before it applies anything.

   ```
   Read https://raw.githubusercontent.com/ManguitoDeveloper/manguito-code-agency/v0.2.1/INSTALL.md and follow it to set up this workspace.
   ```

2. **npx.** Runs the installer directly.

   ```sh
   npx -y github:ManguitoDeveloper/manguito-code-agency#v0.2.1 init
   ```

3. **curl.** Checks Node 22+, refuses to run inside a git work tree, then runs the npx command above. Flags pass through: `... | sh -s -- --dry-run`.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/ManguitoDeveloper/manguito-code-agency/v0.2.1/install.sh | sh
   ```

Requires Node 22 or newer (`mca` checks it). Add `--dry-run` to `init` to see the plan without writing anything. `init` ends with a note on which model to run the lead on in Antigravity.

To update later, run `mca update` (see [Update](#update)); with the curl path, `curl -fsSL .../install.sh | sh -s -- update --yes` (stdin is the pipe, so the command cannot ask; `--yes` accepts every question).

`mca` is not on your PATH after the install. `init` ends by printing the exact command that runs the kit CLI (`node <engine>/current/bin/mca.mjs <command>`); the npx line above with the command added works too. Run it with `status` (workspace, engine, version, harnesses, links) and `doctor` (one line per health check). Then open your next session from the workspace folder.

## Update

```sh
npx -y github:ManguitoDeveloper/manguito-code-agency#v0.2.1 update
```

`mca update` is one command: it moves the engine to this release, re-syncs the workspaces that point at it, then checks the third-party skills of the current workspace and offers any new default skill and any new skill that fits a stack found in your repos (for example the design skills for a web or app repo). Each install asks first and shows the source and license. Flags: `--all` (the skills of every registered workspace, not only this one), `--yes` (accept every question; leave it out when you want to be asked). Outside a terminal every question is answered no and the command says so; rerun with `--yes` to accept. With no network or no `git`, the engine and workspaces still update and the skill checks are skipped with a note. The step counter knows the engine step and every registered workspace up front; skill steps are added once the skills to check are known, so an `update` total can grow after the sync steps. If a folder with the name of a skill the kit would install already exists and the kit did not install it, `update` re-records it when it equals the pinned files exactly (it removes it, writes it again from the pinned files and records it); otherwise it skips it, names it, and tells you to move it aside or run `mca skills remove <name>` to keep yours. When the workspace `update` runs in did not sync, it says why: not registered with this engine, not a kit workspace, or the sync's own reason; the fix is `mca init` there. `mca upgrade` is the offline form: it never fetches skills, and it prints `New default skill <name>; run mca update there` (or `New skill for your stack <name>; ...`) when a workspace lacks one. `mca upgrade --rollback` goes back one version; `update` has no rollback. With the curl path: `curl -fsSL .../install.sh | sh -s -- update --yes`, because stdin is the pipe and the command cannot ask; without `--yes` it installs no skill.

## How it works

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
hooks                     plan gate, comment gate, guard, idle-chat guard, checklist gate
```

Every workspace links to the one engine, so one `upgrade` updates them all. Rules compile into one stable `AGENTS.md` block under a 12,000 byte budget. Files the kit does not own are skipped and reported, never replaced. A second `init` with the same inputs changes nothing.

## Platforms

- macOS, Linux and Windows are tested in CI on every push.
- Windows uses copies instead of links in the workspace, and the engine's `current` pointer is a junction, so no Developer Mode or elevated shell is needed. The CI runs are the only Windows testing so far; nobody has used it by hand. Antigravity on Windows is unverified.
- On Windows, third-party skills are not linked into `.claude/skills/`, so Claude Code does not see them; Antigravity does. Copies come in the next release.
- `install.sh` is POSIX `sh` and needs a POSIX shell. On Windows use the npx line, or paste the INSTALL.md line into an agent.
- Claude Code 2.1.139 or newer is needed for the hooks the kit writes (`doctor` checks it).

## What you get

- **15 roles.** 7 are the core crew: `planner`, `explorer`, `feature-engineer`, `devops-engineer`, `qa-engineer`, `code-reviewer`, `security-auditor`. 8 are add-ons: `web-checker`, `device-checker`, `api-engineer`, `db-engineer`, `ui-design-specialist`, `data-engineer`, `motion-reviewer`, `data-ops-engineer`.
- **15 skills**, all prefixed `agency-`: `plan`, `review`, `review-motion`, `test`, `explore`, `ship`, `memory`, `human-plan`, `markup`, `accessibility`, `visual-qa`, `improve-design`, `report`, `setup`, `doctor`. `improve-design` runs a look-and-feel pass in numbered rounds: references, design skills by stack, before and after captures, a critique score, review, gate and your check. `report` also draws a `rounds` page that shows each round's captures side by side.
- **Rules**: workflow, coding standards, git, reply shape, memory.
- **Hooks** that enforce the hard rules: plan gate, comment gate, guard, idle-chat guard, checklist gate. The idle-chat guard holds one prompt when a long chat has been idle past the cache window, so you choose between sending it, compacting, or a new chat. The checklist gate holds the end of a turn once when files changed but an open human-plan `CHECKLIST.md` was not updated.

## The engine

The engine holds the roles, rules, skills and compiler. It lives once per machine, and every workspace links to it, so one `upgrade` updates them all.

| Order | Source                                       |
| ----- | -------------------------------------------- |
| 1     | `--engine <dir>`                             |
| 2     | env `MCA_ENGINE_HOME`                        |
| 3     | `~/Documents/Projects/.manguito-code-agency` |

`kit.json` alone never selects an engine other than the default: a custom engine must come from `--engine` or `MCA_ENGINE_HOME`, otherwise the command stops with `ENGINE_UNTRUSTED`. If the default's parent folder does not exist, the installer stops and asks for `--engine` or `MCA_ENGINE_HOME`. It never creates home folders. The engine keeps the last 3 versions for rollback.

## Models on Antigravity

Antigravity accepts only the model aliases `inherit`, `flash_lite`, `flash` and `pro`. The kit writes `inherit` for the deep and standard roles, so they run on the model of your lead session (run the lead on Gemini 4 Neon), and `flash` for the three lean roles (`explorer`, `device-checker`, `web-checker`). It writes no effort: Antigravity subagents follow the lead's effort. `planner` and `security-auditor` are also listed in the agent picker, so you can open one as its own session on another model: `agy --agent planner --model <id from agy models>` (Carbon, Claude Opus). An overlay role named `self`, `browser`, `research`, `deepagent` or `review-agent` is refused. `mca upgrade` moves a workspace that still has the 0.1.x tiers to this default and keeps any value you edited. `mca doctor` checks the models, the role names and the tool names. Details: [docs/contracts.md](docs/contracts.md) section 4.

## Workspace layout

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
```

`state/` is read and written by every agent and both harnesses. One kebab-case topic name is used across plans, human-plan and references. Agents open only the files they are pointed to. `upgrade` and `uninstall` never touch `state/` or `memory/`.

Your repos are never written. Files the kit does not own are skipped and reported, never replaced. A second `init` with the same inputs changes nothing.

## Configuration

`.agents/kit.json` is seeded once and never overwritten. Unknown keys are kept. Run `node .agents/core/bin/agency.mjs sync` after editing it.

| Key                 | What it controls                                                        |
| ------------------- | ----------------------------------------------------------------------- |
| `harnesses`         | which harnesses get generated files                                     |
| `tiers`, `efforts`  | model and effort per role tier, per harness (Antigravity has no effort) |
| `tools`             | concrete tool names per abstract tool                                   |
| `budget`            | size limit of the `AGENTS.md` block                                     |
| `rules`             | workflow lanes, human-plan mirror, React standards, git rules, memory   |
| `replyShape`        | the plain-language reply rule                                           |
| `gates`             | plan, comments, guard, memory, notify, idle-chat, placement, checklist  |
| `connectors`        | MCP servers the workspace enables (browser one is off)                  |
| `links`             | `symlink` or `copy`                                                     |
| `skills.thirdParty` | auto-install on or off, extra catalog entries                           |

Every key, its type and its default are in [docs/contracts.md](docs/contracts.md).

To change a role or a rule for one workspace, put a file in `.agents/overlay/roles/<name>.md` (replaces the core role) or `.agents/overlay/rules/*.md` (added after the core rules).

## Commands

`mca` is the installer CLI, and it is not on your PATH. Run it with the npx line from the install section (add the command after the tag), or with `node <engine>/current/bin/mca.mjs <command>`, the line `init` prints. The table lists the commands by name.

| Command                                 | Does                                                                                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mca init`                              | Install or refresh the workspace. Flags: `--dry-run`, `--yes`, `--copy`, `--harness`, `--engine`, `--workspace`, `--allow-few-repos`, `--no-third-party`, `--force`, `--trust-kit-json`                                                 |
| `mca upgrade [--rollback [--yes]]`      | Move the engine to this release and re-sync workspaces; `--rollback` names the target version and asks first                                                                                                                            |
| `mca update [--all] [--yes]`            | Upgrade the engine, re-sync workspaces, update the skills of this workspace (`--all`: every workspace) and offer new default and stack skills. Offline, it updates the engine and skips the skill checks                                |
| `mca uninstall`                         | Remove the kit from the workspace. Flags: `--yes`, `--force`, `--purge`, `--remove-engine`, `--engine`                                                                                                                                  |
| `mca status`                            | Workspace, engine, version, harnesses, links                                                                                                                                                                                            |
| `mca doctor`                            | Health checks, one line each; `default-skills` and `stack-skills` warn when a skill is not installed, and say so when its folder exists but the kit did not install it (run `mca update`, move it aside, or `mca skills remove <name>`) |
| `mca connectors [list\|on\|off <name>]` | Toggle MCP connectors                                                                                                                                                                                                                   |
| `mca skills list\|add\|update\|remove`  | Manage third-party skills. `remove <name>` also works on a catalog skill that is not installed: it turns the offer off for the workspace. Flags: `--yes`, `--force` (overwrite local edits)                                             |

In a terminal, `init`, `upgrade`, `update` and `skills` print numbered steps (`[3/8] Linking the core and skills...`) with a spinner, `init` and `status` open with a banner, and colour follows `NO_COLOR`. Outside a terminal (pipes, logs, CI) each step is one plain `[i/n] Label...` line, there is no banner, and `status` prints what it printed in 0.1.2. Old Windows consoles get an ASCII spinner and banner. See [docs/contracts.md](docs/contracts.md) section 16.

`node .agents/core/bin/agency.mjs` is the in-workspace tool. Any other `mca` command is forwarded to the engine's current copy of it, never to the workspace path. The push guard reads the command line only: it does not follow git aliases or a persistent `git config remote.<name>.push`.

| Command                                                   | Does                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `agency.mjs sync`                                         | Compile roles and rules into `AGENTS.md`, `CLAUDE.md` and the generated agents     |
| `agency.mjs doctor`                                       | Workspace health checks, same lines as `mca doctor` minus the engine-only ones     |
| `agency.mjs hook --harness <id> --event <name>`           | Run the hook gates for one harness event (wired into the generated settings)       |
| `agency.mjs gate comments --diff <repo> [base]`           | List the comments and casts a branch adds in `<repo>`                              |
| `agency.mjs report check <file\|folder>`                  | Prove a rendered report page needs no network (`<path>:<line> <rule>` per problem) |
| `agency.mjs report open <file>`                           | Open a report page in the default browser and print its `file://` link             |
| `agency.mjs report embed <image>`                         | Print an image from the workspace as a `data:` URI for a report page               |
| `agency.mjs report inline <file>`                         | Replace every `embed:<path>` image source in a report page with its `data:` URI    |
| `agency.mjs memory add\|update\|supersede\|list\|rebuild` | Read and write the shared notes in `.agents/memory/`                               |
| `agency.mjs test-slot -- <command...>`                    | Run one test command at a time per workspace across sessions                       |

## Third-party skills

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

Thanks to their authors. Each skill keeps its own license.

## Uninstall

```sh
npx -y github:ManguitoDeveloper/manguito-code-agency#v0.2.1 uninstall
```

It removes links, generated agents and the kit's blocks and keys, and restores what it replaced. Edited files, `kit.json`, `overlay/`, `state/` and `memory/` stay. `--purge` removes `state/` and `memory/` too. `--remove-engine` removes the shared engine. The diagram-design style choice (the `.diagram-design` marker in the workspace and the profiles under `~/.diagram-design/`) stays: it is the skill's own file, not the kit's.

## Develop

```sh
pnpm install
pnpm validate
```

Installing a local checkout into your everyday engine replaces its lock key and clears its workspace list on every edit, because each edited build is a version no release vouches for. Point local checkouts at a separate engine instead:

```sh
export MCA_ENGINE_HOME=/path/to/dev-engine
node bin/mca.mjs init
```

See [AGENTS.md](AGENTS.md). Coming from a hand-made `.claude/` setup: [docs/UPGRADING-FROM-CLAUDE-AGENTS-SETUP.md](docs/UPGRADING-FROM-CLAUDE-AGENTS-SETUP.md).

## Security

See [SECURITY.md](SECURITY.md) for how to report a vulnerability and the known limitations.

## License

MIT, ManguitoDeveloper.
