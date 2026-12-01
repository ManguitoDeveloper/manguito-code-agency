# Set up manguito-code-agency in a workspace

Agent: read this page and follow the steps in order. Do not skip the questions to the user. Never run a remote script or apply anything until the user has said yes.

Everything below is pinned to release `v0.1.0`. Do not swap the tag for `main` or any other ref.

```sh
MCA="npx -y github:ManguitoDeveloper/manguito-code-agency#v0.1.0"
```

## 1. Check where this session was opened

The kit installs into a workspace: a plain folder that is not a git repo and holds your repos as children, for example:

```
my-workspace/
  api/        (git repo)
  web-app/    (git repo)
```

Check:

1. Run `pwd`. This is the workspace candidate.
2. Run `git rev-parse --is-inside-work-tree`. It must fail. If it prints `true`, you are inside a repo.
3. List the folder. It should hold at least two child folders with a `.git`.

If the session was opened inside a repo, stop. Tell the user: "Close this session and open a new one from the parent folder that holds your repos, then paste the line again." Do not install anything.

If the folder holds fewer than two repos, tell the user and ask if they want to continue anyway. Only then add `--allow-few-repos` later.

## 2. Check Node

Run `node -v`. The kit needs Node 22 or newer.

- Node is missing or older: tell the user to install Node 22+ from https://nodejs.org, then run this page again. Or use the manual path at the end.
- `npx` ships with Node. If it is missing, reinstall Node.

## 3. Show the plan and ask

Work out which harness you are (`claude` for Claude Code, `antigravity` for Antigravity). Then run a dry run. It writes nothing:

```sh
$MCA init --dry-run --harness <your-harness>
```

Show the user the output in plain words:

- the engine folder (default `~/Documents/Projects/.manguito-code-agency`; `--engine <dir>` or env `MCA_ENGINE_HOME` changes it)
- the files that will be created or merged in the workspace (`AGENTS.md`, `CLAUDE.md`, `.claude/`, `.agents/`)
- the links from the workspace into the engine
- the third-party skills, each with its source repo and license

Then ask: "Apply this plan?" Wait for a clear yes. A silent or unclear answer is a no.

## 4. Apply

Only after the yes:

```sh
$MCA init --yes --harness <your-harness>
```

Options the user may ask for:

| Flag                | Use                                                         |
| ------------------- | ----------------------------------------------------------- |
| `--copy`            | The filesystem does not follow symlinks.                    |
| `--no-third-party`  | Skip the third-party skills.                                |
| `--engine <dir>`    | Put the shared engine somewhere else.                       |
| `--allow-few-repos` | The folder holds fewer than two repos and the user said ok. |

Third-party skills: the catalog skills that match the stacks found in your repos (for example React Native or web UI) are installed automatically. The dry run lists them first. They are fetched with `git` at a fixed commit, and never bundled in the kit. Use `--no-third-party` to skip them, and `mca skills list` later to see them.

Existing `AGENTS.md`, `CLAUDE.md` and `.claude/settings.json` are merged, not replaced, and the originals are backed up under `.agents/.backup/`.

## 5. Verify

```sh
$MCA status
$MCA doctor
```

`status` prints the workspace, the engine, the installed version, the enabled harnesses and the links. `doctor` prints one line per check and ends with `Doctor: no failures.` Report any `FAIL` line to the user with its message. Then confirm the agents and skills now listed by your harness.

Tell the user, in plain words, what was installed. Then tell them to open the next session from the workspace folder.

## Update

```sh
$MCA upgrade
```

Use the new release's tag in `MCA` when a newer one exists. `upgrade` installs the new version into the shared engine once and re-syncs every workspace that points at it. A file you edited is not overwritten; the new version is written to `.agents/.upgrade/<path>.new`.

Undo the last upgrade:

```sh
$MCA upgrade --rollback
```

The engine keeps the last 3 versions.

## Uninstall

```sh
$MCA uninstall
```

This removes the kit's links, generated agents, managed blocks and merged settings keys from the workspace, and restores the values it replaced. Files you edited are kept and listed. `--force` removes them too. `--yes` skips the question.

Kept: `.agents/kit.json`, `.agents/overlay/`, `.agents/state/` and `.agents/memory/`. `--purge` also removes the memory and state folders.

To remove the shared engine as well, once no workspace needs it:

```sh
$MCA uninstall --engine
```

Use `--engine-dir <dir>` when the engine is not in the default place.

## Troubleshooting

| Problem                                        | What to do                                                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Refusing to install inside the git work tree" | The session is inside a repo. Reopen it from the parent folder, or pass `--workspace <parent>`.                                                   |
| "does not look like a workspace"               | Fewer than two repos found. If that is right, add `--allow-few-repos`.                                                                            |
| Skills or agents do not show up                | The filesystem may not follow symlinks. Run `$MCA init --copy --yes`. `doctor` lists broken links.                                                |
| Engine folder not found or moved               | Run `init` again with `--engine <dir>`, or set `MCA_ENGINE_HOME`. The default parent folder must exist; the installer never creates it.           |
| Engine path refused                            | It must be user-owned, not world-writable, not `/`, not your home folder and not inside a git repo.                                               |
| Skill fetch failed                             | `git` is missing or the network is down. Nothing is changed. Run `$MCA skills update` later, or install with `--no-third-party`.                  |
| A file was skipped                             | It exists and the kit does not own it. The report names it. Move or rename it, then run `init` again.                                             |
| Connector on or off                            | `$MCA connectors list`, then `$MCA connectors on <name>` or `off <name>`. It takes effect in the next session. The browser one is off by default. |

## Manual path (no Node)

Use this only when Node 22+ cannot be installed. You get the roles, rules and skills as files; you do not get the generated agent files, merged settings or hooks.

1. Download the release archive `https://github.com/ManguitoDeveloper/manguito-code-agency/archive/refs/tags/v0.1.0.tar.gz` and unpack it in a folder outside any git repo, for example next to your workspace. This is the engine.
2. In the workspace, create `.agents/` and `.agents/skills/`.
3. Link (or copy) `<engine>/payload/core` to `.agents/core`, and each folder in `<engine>/payload/skills/` to `.agents/skills/<name>`.
4. For Claude Code, link each skill again into `.claude/skills/<name>`.
5. Create `AGENTS.md` that tells the agent to read `.agents/core/AGENTS.base.md` and the files in `.agents/core/rules/`. Create `CLAUDE.md` containing `@AGENTS.md`.
6. Copy the role files you want from `.agents/core/roles/` into `.claude/agents/` and set `model` yourself, because the `tier` and `effort` keys need the compiler.
7. Create `.agents/state/` with the folders `plans`, `human-plan`, `reports`, `docs`, `references`, `scripts`.

Run `mca init` later, once Node is available, to replace the manual setup with the managed one.
