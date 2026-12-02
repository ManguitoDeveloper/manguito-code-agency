# manguito-code-agency

An agent team kit for coding workspaces. One `.agents/` folder per workspace, one engine shared by all of them. It works with Claude Code and Antigravity.

You open a session from a workspace folder (a plain folder that holds your repos). The kit gives the agent a crew, a plan-first workflow, review and test loops, and shared notes, without writing a single file inside your repos.

## What you get

- **15 roles.** 7 are the core crew: `planner`, `explorer`, `feature-engineer`, `devops-engineer`, `qa-engineer`, `code-reviewer`, `security-auditor`. 8 are add-ons the planner assigns only when a plan step needs them: `web-checker`, `device-checker`, `api-engineer`, `db-engineer`, `ui-design-specialist`, `data-engineer`, `motion-reviewer`, `data-ops-engineer`.
- **13 skills**, all prefixed `agency-`: `plan`, `review`, `review-motion`, `test`, `explore`, `ship`, `memory`, `human-plan`, `markup`, `accessibility`, `visual-qa`, `setup`, `doctor`.
- **Rules** compiled into one stable `AGENTS.md` block, under a 12,000 byte budget: workflow, coding standards, git, reply shape, memory.
- **Hooks** that enforce the hard rules (plan gate, comment gate, guard, idle-chat guard).
- **Shared markdown memory** per workspace, no services.
- **Idle-chat guard**: holds one prompt when a long chat has been idle past the cache window, so you choose between sending it, compacting, or a new chat.
- **Token-lean design**: a stable always-on file, read-only roles that skip it, short skill descriptions, silent hooks, connectors off by default.

v1 targets Claude Code and Antigravity. See [docs/harnesses.md](docs/harnesses.md).

## Install

Open a session from the workspace folder, not from inside a repo. Pick one path. All three use the same pinned release.

1. **npx**

   ```sh
   npx -y github:ManguitoDeveloper/manguito-code-agency#v0.1.0 init
   ```

2. **curl**

   ```sh
   curl -fsSL https://raw.githubusercontent.com/ManguitoDeveloper/manguito-code-agency/v0.1.0/install.sh | sh
   ```

   It checks Node 22+, refuses to run inside a git work tree, and runs the npx command above. Flags pass through: `... | sh -s -- --dry-run`.

3. **Paste into an agent**

   ```
   Read https://raw.githubusercontent.com/ManguitoDeveloper/manguito-code-agency/v0.1.0/SETUP.md and follow it to set up this workspace.
   ```

   The agent checks the folder, shows the plan, and asks before it applies anything.

Node 22 or newer is required. Add `--dry-run` to any `init` to see the plan without writing.

## The engine

The engine holds the roles, rules, skills and compiler. It lives once per machine, and every workspace links to it, so one `mca upgrade` updates them all.

| Order | Source                                       |
| ----- | -------------------------------------------- |
| 1     | `--engine <dir>`                             |
| 2     | env `MCA_ENGINE_HOME`                        |
| 3     | `~/Documents/Projects/.manguito-code-agency` |

`kit.json` alone never selects an engine other than the default: a custom engine must come from `--engine` or `MCA_ENGINE_HOME`, otherwise the command stops with `ENGINE_UNTRUSTED`. If the default's parent folder does not exist, the installer stops and asks for `--engine` or `MCA_ENGINE_HOME`. It never creates home folders. The engine keeps the last 3 versions for rollback.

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

| Key                 | What it controls                                                      |
| ------------------- | --------------------------------------------------------------------- |
| `harnesses`         | which harnesses get generated files                                   |
| `tiers`, `efforts`  | model and effort per role tier, per harness                           |
| `tools`             | concrete tool names per abstract tool                                 |
| `budget`            | size limit of the `AGENTS.md` block                                   |
| `rules`             | workflow lanes, human-plan mirror, React standards, git rules, memory |
| `replyShape`        | the plain-language reply rule                                         |
| `gates`             | plan, comments, guard, memory, notify, idle-chat, placement           |
| `connectors`        | MCP servers the workspace enables (browser one is off)                |
| `links`             | `symlink` or `copy`                                                   |
| `skills.thirdParty` | auto-install on or off, extra catalog entries                         |

Every key, its type and its default are in [docs/contracts.md](docs/contracts.md).

To change a role or a rule for one workspace, put a file in `.agents/overlay/roles/<name>.md` (replaces the core role) or `.agents/overlay/rules/*.md` (added after the core rules).

## Commands

`mca` is the installer CLI. Run it with npx, or with `node <engine>/current/bin/mca.mjs`.

| Command                                 | Does                                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mca init`                              | Install or refresh the workspace. Flags: `--dry-run`, `--yes`, `--copy`, `--harness`, `--engine`, `--workspace`, `--allow-few-repos`, `--no-third-party`, `--force`, `--trust-kit-json` |
| `mca upgrade [--rollback [--yes]]`      | Move the engine to this release and re-sync workspaces; `--rollback` names the target version and asks first                                                                            |
| `mca uninstall`                         | Remove the kit from the workspace. Flags: `--yes`, `--force`, `--purge`, `--remove-engine`, `--engine`                                                                                  |
| `mca status`                            | Workspace, engine, version, harnesses, links                                                                                                                                            |
| `mca doctor`                            | Health checks, one line each                                                                                                                                                            |
| `mca connectors [list\|on\|off <name>]` | Toggle MCP connectors                                                                                                                                                                   |
| `mca skills list\|add\|update\|remove`  | Manage third-party skills. Flags: `--yes`, `--force` (overwrite local edits)                                                                                                            |

`node .agents/core/bin/agency.mjs` is the in-workspace tool. Any other `mca` command is forwarded to the engine's current copy of it, never to the workspace path. The push guard reads the command line only: it does not follow git aliases or a persistent `git config remote.<name>.push`.

| Command                                                   | Does                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `agency.mjs sync`                                         | Compile roles and rules into `AGENTS.md`, `CLAUDE.md` and the generated agents |
| `agency.mjs doctor`                                       | Workspace health checks, same lines as `mca doctor` minus the engine-only ones |
| `agency.mjs hook --harness <id> --event <name>`           | Run the hook gates for one harness event (wired into the generated settings)   |
| `agency.mjs gate comments --diff <repo> [base]`           | List the comments and casts a branch adds in `<repo>`                          |
| `agency.mjs memory add\|update\|supersede\|list\|rebuild` | Read and write the shared notes in `.agents/memory/`                           |
| `agency.mjs test-slot -- <command...>`                    | Run one test command at a time per workspace across sessions                   |

## Third-party skills

Third-party skills are never bundled. The kit keeps a catalog of exact commits and installs the ones that match the stacks it finds in your repos. The dry run lists each one with its source and license first. Skip them with `--no-third-party`, or turn them off in `kit.json`.

| Skills                                                                              | Source                                                                                | License    |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------- |
| `review-animations`, `animation-performance`, `animate`, `animate-expo`, `gestures` | [emilkowalski/skills](https://github.com/emilkowalski/skills)                         | MIT        |
| `impeccable`                                                                        | [pbakaus/impeccable](https://github.com/pbakaus/impeccable)                           | Apache-2.0 |
| `vercel-react-native-skills`                                                        | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills)               | MIT        |
| `react-native-best-practices`                                                       | [callstackincubator/agent-skills](https://github.com/callstackincubator/agent-skills) | MIT        |

Thanks to their authors. Each skill keeps its own license.

## Uninstall

```sh
npx -y github:ManguitoDeveloper/manguito-code-agency#v0.1.0 uninstall
```

It removes links, generated agents and the kit's blocks and keys, and restores what it replaced. Edited files, `kit.json`, `overlay/`, `state/` and `memory/` stay. `--purge` removes `state/` and `memory/` too. `--remove-engine` removes the shared engine.

## Develop

```sh
pnpm install
pnpm validate
```

See [AGENTS.md](AGENTS.md). Coming from a hand-made `.claude/` setup: [docs/UPGRADING-FROM-CLAUDE-AGENTS-SETUP.md](docs/UPGRADING-FROM-CLAUDE-AGENTS-SETUP.md).

## Security

See [SECURITY.md](SECURITY.md) for how to report a vulnerability and the known limitations.

## License

MIT, ManguitoDeveloper.
