# Contracts

The stable surface between the kit and the workspaces that consume it. Anything not listed here is internal and may change between versions. Every schema carries a `schema` integer; a reader refuses a higher number than it knows.

Defaults: `payload/core/defaults/kit.json`, inside the core so `.agents/core` is self-sufficient in link and copy modes. Seed files: `payload/workspace/overlay/`, `payload/workspace/state/`. Frontmatter parser: `payload/core/lib/frontmatter.mjs`.

## 1. Engine

One engine per machine, shared by every workspace. Path resolution order: `--engine <dir>`, then env `MCA_ENGINE_HOME`, then `<home>/Documents/Projects/.manguito-code-agency` built from `os.homedir()`. If the default's parent folder is missing the installer stops and asks for `--engine` or `MCA_ENGINE_HOME`; it never creates home folders.

```
.manguito-code-agency/
  engine.json
  lock.key
  workspaces.json
  current -> versions/<id>
  versions/<id>/
  .lock
```

| Entry                  | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `engine.json`          | `{ "kit": "manguito-code-agency", "engineSchema": 1, "installedVersions": [...] }`. The installer refuses a non-empty directory without it. `installedVersions` is a hint only and decides nothing. The engine switches `current` only to a version whose files the running release vouches for: its own files, or a release whose aggregate file hash is listed in the running package's `payload/core/releases.json` (`VERSION_UNVOUCHED` otherwise). `upgrade --rollback` prints the target and asks for confirmation (`--yes` skips it).           |
| `lock.key`             | 32 random bytes, mode 0600, owned by the user, created with the engine and never copied into a workspace. It signs every `kit.lock.json` (section 5). A key that is not a 32-byte private file owned by you stops the command with `LOCK_KEY_INVALID`.                                                                                                                                                                                                                                                                                                 |
| `workspaces.json`      | `{ "schema": 1, "workspaces": [{ "path": "<absolute workspace path>" }] }`. A registry for `upgrade` and `doctor`; an entry is trusted only if the path holds `.agents/kit.json` pointing here. Registering a workspace drops registry paths that no longer exist, including one on a drive that is not mounted right now; run `mca init` there again after reconnecting it.                                                                                                                                                                           |
| `versions/<id>/`       | Immutable copy of the package file set plus `MANIFEST.json`. Never edited by hand. Before a version is reused, rolled back to, or run by the sync step, every file is hashed against `MANIFEST.json`; any modified, missing or extra file stops the command with `VERSION_CONFLICT` and nothing is run.                                                                                                                                                                                                                                                |
| `MANIFEST.json`        | `{ "schema": 1, "version": "<id>", "files": { "<relative path>": "<sha256>" } }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `<id>`                 | The package version, or `<version>+<hash8>` (first 8 hex of the manifest hash) when installed from a local checkout.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `current`              | Relative symlink to `versions/<id>`. Flipped atomically (temp symlink, then rename) under `.lock` by init, upgrade and rollback. On Windows it is a junction to the absolute `versions/<id>` folder, so no Developer Mode is needed; the flip moves the old junction aside, renames the new one in and retries on a locked file. If a link cannot be created the command stops with `SYMLINK_UNAVAILABLE`.                                                                                                                                             |
| `.lock`                | Install and upgrade lock; one shared implementation (`payload/core/lib/lock.mjs`) with the memory store: exclusive create holding pid, host and time; a waiter breaks a lock that is stale (dead owner on this host, or older than the age limit) behind a `.lock.break` guard. Age limit 60 s here, 10 s for memory.                                                                                                                                                                                                                                  |
| Retention              | The last 3 versions are kept so an in-flight hook finishes on the version it started with, and rollback flips `current` back. Versions the release does not vouch for move to `quarantine/` (section 5, vouched code), which keeps the 3 newest.                                                                                                                                                                                                                                                                                                       |
| Engine from `kit.json` | With no `--engine` and no `MCA_ENGINE_HOME`, the engine named by the workspace's `kit.json` (`engine.home`) is used only when it resolves to the default engine path. Any other engine comes from `--engine <dir>` (`uninstall` also accepts `--engine-dir <dir>` as an alias) or `MCA_ENGINE_HOME`; otherwise the command stops with `ENGINE_UNTRUSTED` and one line naming both. This holds for every command that chooses an engine (`init`, `upgrade`, `upgrade --rollback`, `uninstall`, `status`, `doctor`, `connectors`, `skills`, forwarding). |
| Engine path safety     | User-owned, not group or world writable, not `/`, not the home folder, not inside a workspace or a git work tree, and either empty or carrying `engine.json`.                                                                                                                                                                                                                                                                                                                                                                                          |

## 2. Workspace

A folder outside any git work tree that holds child git repositories. Sessions are opened from it. Child repositories are never written.

```
<workspace>/
  AGENTS.md
  CLAUDE.md
  .claude/agents/<name>.md
  .claude/skills/<name>
  .claude/settings.json
  .mcp.json
  .agents/
    kit.json
    kit.lock.json
    core -> <engine>/current/payload/core
    skills/agency-<name> -> <engine>/current/payload/skills/agency-<name>
    overlay/rules/*.md
    overlay/roles/<name>.md
    memory/
    state/
    agents/<name>/agent.md
    hooks.json
    .backup/<timestamp>/
    .upgrade/<path>.new
```

| Path                                      | Owner         | Notes                                                                                                                                             |
| ----------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`, `CLAUDE.md`                  | shared        | Only the managed block (section 7) belongs to the kit.                                                                                            |
| `.claude/agents/`, `.agents/agents/`      | kit generated | One file per role per enabled harness; carries `generated-by: manguito-code-agency`.                                                              |
| `.claude/skills/<name>`                   | kit link      | Relative symlink to `../../.agents/skills/<name>`; a non-kit entry of the same name is left alone and reported.                                   |
| `.claude/settings.json`, `.mcp.json`      | merged        | Kit entries only (section 6); other keys and key order kept.                                                                                      |
| `.agents/kit.json`                        | user          | Seeded once from `payload/core/defaults/kit.json`; never overwritten.                                                                             |
| `.agents/kit.lock.json`                   | kit generated | Section 5.                                                                                                                                        |
| `.agents/core`, `.agents/skills/agency-*` | kit link      | Relative links into `<engine>/current`; `links.mode: "copy"` (or `--copy`) copies instead and records `copied`. On Windows the kit always copies. |
| `.agents/overlay/`                        | user          | `rules/*.md` compiled after the core rules; `roles/<name>.md` replaces the core role of the same name.                                            |
| `.agents/memory/`                         | shared        | `MEMORY.md` (derived index, 200 lines max), `entries/<slug>.md`, `journal.jsonl`. Local to the workspace; never uninstalled without `--purge`.    |
| `.agents/state/`                          | shared        | Section 9. Never touched by `uninstall` or `upgrade`.                                                                                             |
| `.agents/.backup/`, `.agents/.upgrade/`   | kit           | Originals of pre-existing files first touched; `.new` files for locally edited generated files on upgrade.                                        |

### Link rules

1. Links are created only from the workspace into the engine's `current`, as relative paths.
2. A link path that exists and is not ours is skipped and reported, never replaced.
3. `uninstall` removes only links whose target resolves into the engine.
4. Writes are confined to two roots: the workspace excluding every child repo (realpath-checked, never following a symlink out), and the resolved engine directory.
5. Engine code finds its workspace by walking up to the nearest `.agents/kit.json`, starting from `CLAUDE_PROJECT_DIR`, then the harness's workspace roots, then the event `cwd`; never from its own file location, because Node resolves the linked entry to a real path inside the engine. A `kit.json` whose folder is inside a git work tree is never accepted (a child repo's own `.agents/` cannot take over the hooks, the compiler, the memory CLI or `mca` forwarding). Hooks and `mca` forwarding trust a workspace only when it is listed in the `workspaces.json` of a known engine (`MCA_ENGINE_HOME`, else the default engine folder, plus the engine of the running core, accepted only for the exact layout `<engine>/versions/<id>/payload/core` with a valid `engine.json` marker at `<engine>`, so a copied core never names an engine; an engine that contains the workspace or sits inside it is refused) and its `kit.json` `engine.home` resolves to that engine; the `engine.home` of the folder under test never selects the engine. In the hooks `.agents/core` must also exist: a link must resolve to the running core, a real folder (copy mode) is accepted when the workspace is registered. An untrusted candidate is skipped and the next start is tried (Antigravity `workspacePaths` in order); with none trusted the hook still runs the guard with the built-in defaults. `mca` forwarding with an unregistered workspace fails with `WORKSPACE_UNTRUSTED`; an engine outside the default folder needs `MCA_ENGINE_HOME`.

## 3. `kit.json`

User configuration, seeded once. Unknown keys are preserved. Defaults live in `payload/core/defaults/kit.json`.

| Key                              | Type                                              | Default                                                                                                                                                                                                                                  | Meaning                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`                         | integer                                           | `1`                                                                                                                                                                                                                                      | Schema version.                                                                                                                                                                                                                                                                                            |
| `engine.home`                    | string                                            | `""`                                                                                                                                                                                                                                     | Engine directory, absolute or relative to the workspace. Empty until `init` writes the resolved path.                                                                                                                                                                                                      |
| `workspace.repos`                | string[]                                          | `[]`                                                                                                                                                                                                                                     | Child repository folders found at `init`; informational, used by gate defaults.                                                                                                                                                                                                                            |
| `harnesses.<id>.enabled`         | boolean                                           | claude, antigravity: `true`                                                                                                                                                                                                              | Which targets `sync` writes.                                                                                                                                                                                                                                                                               |
| `tiers.<harness>.<tier>`         | string                                            | section 4                                                                                                                                                                                                                                | Model per tier. An empty string omits `model` so the session's model is inherited.                                                                                                                                                                                                                         |
| `efforts.<harness>.<effort>`     | string                                            | section 4                                                                                                                                                                                                                                | Effort value per abstract effort.                                                                                                                                                                                                                                                                          |
| `tools.<harness>.<tool>`         | string[]                                          | section 4                                                                                                                                                                                                                                | Concrete tools per abstract tool.                                                                                                                                                                                                                                                                          |
| `budget.alwaysOnBytes`           | integer                                           | `12000`                                                                                                                                                                                                                                  | `sync` fails when the `AGENTS.md` managed block is larger.                                                                                                                                                                                                                                                 |
| `budget.hardCeilingBytes`        | integer                                           | `20000`                                                                                                                                                                                                                                  | Upper bound for `alwaysOnBytes`; under Antigravity's 24 KB per-file cap.                                                                                                                                                                                                                                   |
| `rules.workflow.lanes`           | boolean                                           | `false`                                                                                                                                                                                                                                  | Opt-in parallel lanes; off means one builder at a time.                                                                                                                                                                                                                                                    |
| `rules.workflow.humanPlanMirror` | boolean                                           | `true`                                                                                                                                                                                                                                   | Every plan ships a plain-language mirror under `state/human-plan/`.                                                                                                                                                                                                                                        |
| `rules.codingStandards.react`    | boolean                                           | `false`                                                                                                                                                                                                                                  | Include the React-specific section (renderer maps, early returns).                                                                                                                                                                                                                                         |
| `rules.git.*`                    | booleans                                          | all `true`                                                                                                                                                                                                                               | `branchPerTask`, `commitOnlyWhenAsked`, `manualTestGate`, `conventionalCommits`, `noAiAttribution`; each toggles its line in the git rule.                                                                                                                                                                 |
| `rules.memory.enabled`           | boolean                                           | `true`                                                                                                                                                                                                                                   | Include the memory rule and pointer.                                                                                                                                                                                                                                                                       |
| `replyShape.enabled`             | boolean                                           | `true`                                                                                                                                                                                                                                   | Include the reply-shape rule.                                                                                                                                                                                                                                                                              |
| `gates.<name>.enabled`           | boolean                                           | all `true` except `notify`                                                                                                                                                                                                               | Gates: `plan`, `comments`, `guard`, `memory`, `notify`, `staleChat`, `placement`. Env `AGENCY_SKIP_<NAME>=1` skips one (`staleChat` becomes `AGENCY_SKIP_STALE_CHAT`).                                                                                                                                     |
| `gates.plan`                     | `sourceGlobs`, `plansDir`, `windowDays`           | `*/src/**`, `*/app/**`, `*/lib/**`; `.agents/state/plans`; `10`                                                                                                                                                                          | Warn on a write to matching source when no recent plan names the file.                                                                                                                                                                                                                                     |
| `gates.comments`                 | `include`, `exclude`, `jsdoc`                     | `["*/**"]`; build, cache and dot folders; `"none"`                                                                                                                                                                                       | Warn when an edit adds a comment or a cheap cast (`as any`, `as unknown`, a TS suppression directive) in JS/TS, Python, shell or SQL. Pragmas and `TODO(...)` pass; `jsdoc: "tags"` also passes tag-only JSDoc blocks. `agency.mjs gate comments [--diff <repo> [base]]` runs the same scan over a branch. |
| `gates.guard`                    | `protectedBranches`, `readOnlyPaths`, `noGitInit` | `main`, `master`; `.agents/core/**`, `.agents/skills/agency-*/**`, `.agents/kit.json`, `.agents/kit.lock.json`, `.agents/hooks.json`, `.agents/.backup/**`, `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`; `["."]` | Block destructive shell, secrets in written content, writes to read-only paths, `git init` in listed folders. The built-in protected set always applies; `readOnlyPaths` in `kit.json` only adds to it.                                                                                                    |
| `gates.notify`                   | `command`, `minSeconds`                           | `""`, `120`                                                                                                                                                                                                                              | Off by default; runs `command` detached with title and first line.                                                                                                                                                                                                                                         |
| `gates.staleChat`                | `idleMinutes`, `minTokens`                        | `60`, `150000`                                                                                                                                                                                                                           | Hold one prompt once per idle gap when the chat has been idle longer than `idleMinutes` and holds more than `minTokens` (transcript bytes / 4).                                                                                                                                                            |
| `gates.placement.kinds`          | `{ match, allowedIn }[]`                          | `[]`                                                                                                                                                                                                                                     | A new file matching a `match` glob outside every `allowedIn` glob produces a warning. Empty means the gate has nothing to check.                                                                                                                                                                           |
| `memory.claudeAutoMemory`        | `"off" \| "on"`                                   | `"off"`                                                                                                                                                                                                                                  | `off` writes `autoMemoryEnabled: false` into `.claude/settings.json`.                                                                                                                                                                                                                                      |
| `connectors[]`                   | `{ name, enabled, command, args }`                | `chrome-devtools`, `enabled: false`                                                                                                                                                                                                      | MCP servers the workspace may use. `.mcp.json` holds enabled connectors only, so a disabled one (the browser connector by default) is not written until you turn it on. The kit approves (`enabledMcpjsonServers`) only shipped names that are enabled. `mca connectors on\|off <name>` toggles.           |
| `links.mode`                     | `"symlink" \| "copy"`                             | `"symlink"`                                                                                                                                                                                                                              | How skills and `core` are linked.                                                                                                                                                                                                                                                                          |
| `links.copyFor`                  | string[]                                          | `[]`                                                                                                                                                                                                                                     | Harness ids forced to copy even when `mode` is `symlink`.                                                                                                                                                                                                                                                  |
| `state.folders`                  | string[]                                          | section 9                                                                                                                                                                                                                                | Folders `init` creates under `.agents/`.                                                                                                                                                                                                                                                                   |
| `skills.thirdParty.autoInstall`  | boolean                                           | `true`                                                                                                                                                                                                                                   | Install catalog skills whose stack tags match the detected stacks; `--no-third-party` skips for one run.                                                                                                                                                                                                   |
| `skills.thirdParty.entries`      | catalog entries                                   | `[]`                                                                                                                                                                                                                                     | Extra skills this workspace adds, same shape as the catalog (section 8).                                                                                                                                                                                                                                   |

Token levers (always-on prefix stable, lean read-only roles, connector list, short skill descriptions, silent hooks) are all expressed above: `budget`, role `alwaysOn`, `connectors`, and the gates.

## 4. Roles, tiers, efforts, tools

Canonical role file `core/roles/<name>.md` (or `overlay/roles/<name>.md`), frontmatter in the restricted subset of section 10:

| Key           | Values                                                              | Notes                                                                                                       |
| ------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `name`        | kebab-case                                                          | Matches the file name.                                                                                      |
| `description` | one line                                                            | Listed on every request; keep short.                                                                        |
| `tier`        | `deep`, `standard`, `fast`                                          | Mapped through `kit.json` `tiers`.                                                                          |
| `effort`      | `low`, `medium`, `high`, `xhigh`                                    | Mapped through `kit.json` `efforts`.                                                                        |
| `access`      | `read-only`, `plans-only`, `write`                                  | Constrains the tool list.                                                                                   |
| `alwaysOn`    | boolean, default `true`                                             | `false` for read-only roles: the harness skips the always-on file where it can, otherwise the body says so. |
| `tools`       | list of `read`, `search`, `write`, `edit`, `shell`, `web`, `agents` | Translated through `kit.json` `tools`.                                                                      |

| Tier       | Claude   | Antigravity  |
| ---------- | -------- | ------------ |
| `deep`     | `opus`   | `pro`        |
| `standard` | `sonnet` | `flash`      |
| `fast`     | `haiku`  | `flash_lite` |

Effort maps one-to-one on Claude; Antigravity has no `xhigh`, so it maps to `high`. Tool tables are in the `tools` key of `payload/core/defaults/kit.json`; an abstract tool mapped to an empty list is dropped for that harness, and duplicates are removed in order. Antigravity roles are written with `mainAgent: true` and `subagent: true`. Generated role files carry `generated-by: manguito-code-agency`.

| Abstract tool | Claude                  | Antigravity                                      |
| ------------- | ----------------------- | ------------------------------------------------ |
| `read`        | `Read`                  | `read_file`                                      |
| `search`      | `Grep`, `Glob`          | none (use `run_command`)                         |
| `write`       | `Write`                 | `write_file`                                     |
| `edit`        | `Edit`                  | `edit_file`                                      |
| `shell`       | `Bash`, `PowerShell`    | `run_command`                                    |
| `web`         | `WebFetch`, `WebSearch` | `search_web`                                     |
| `agents`      | `Agent`                 | `invoke_subagent`, `send_message`, `manage_task` |

The Antigravity names are the ones the harness's own agents use and its built-in docs list. `grep_search`, `find_by_name` and `read_url_content` appear in neither, so they are not used: search runs through `run_command` (`rg`, `find`, `git grep`), and `search` maps to nothing so a role without `shell` never gains a command runner. Every role with `search` except the browser checker also has `shell`.

Generated files:

| Harness     | Path                             | Frontmatter                                                                                                                                                            |
| ----------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude      | `.claude/agents/<name>.md`       | `name`, `description`, `model` (omitted when the tier entry is empty), `effort`, `tools` (comma list), `omitClaudeMd: true` when `alwaysOn` is `false`, `generated-by` |
| Antigravity | `.agents/agents/<name>/agent.md` | `name`, `description`, `model` (omitted when empty), `effort`, `mainAgent`, `subagent`, `tools` (list), `generated-by`                                                 |

Each body is a one-paragraph per-harness preamble (how to spawn a subagent, tool names) and the role body. A role with `alwaysOn: false` whose body does not already open with "Read only your brief and this role." gets that line first. A file that already exists without `generated-by: manguito-code-agency` is skipped and reported, never overwritten.

## 4a. `agency.mjs sync`

`node .agents/core/bin/agency.mjs sync [--workspace <dir>]`. The workspace is `--workspace`, else the folder of the nearest trusted `.agents/kit.json` (rule 5 of the link rules); never the engine's own location. `.agents/kit.json` is merged over `payload/core/defaults/kit.json` (found relative to the script, so it works from a copied `.agents/core` too), so a missing key takes the default.

1. Loads core roles, then `overlay/roles/<name>.md` (same name replaces; a new name is added).
2. Compiles the `AGENTS.md` block: `core/AGENTS.base.md`, the core rules in the fixed order `workflow`, `coding-standards`, `git`, `reply-shape`, `memory` (any other core rule after them, alphabetically), then `overlay/rules/*.md` in filename order. Section 13 conditionals apply to all of them. `memory.md` is skipped when `rules.memory.enabled` is `false`, `reply-shape.md` when `replyShape.enabled` is `false`.
3. Measures the block including its markers. Above `budget.hardCeilingBytes` it refuses; above `budget.alwaysOnBytes` it fails. Either error exits 1 before any file is written.
4. Writes `AGENTS.md`, `.claude/agents/*.md` and `CLAUDE.md` (Claude enabled), `.agents/agents/*/agent.md` (Antigravity enabled). `CLAUDE.md` holds one block: `@AGENTS.md`, then `@.agents/memory/MEMORY.md` last (omitted when `rules.memory.enabled` is `false`).
5. Text outside a managed block is kept byte for byte; a file with unbalanced markers is refused (exit 1) and the rest still sync. Unchanged files are not rewritten.

It writes nothing else: no links, settings, hooks or lock.

## 5. `kit.lock.json`

Written by `init`, `upgrade`, `uninstall` (when files are kept), `skills` and `connectors`; never by `agency.mjs sync`. The kit's record of what it wrote. Never edited by hand.

The record is untrusted input unless the kit wrote it, so it is signed. Every write (the journal writes of an interrupted `init` included) adds `keyId` (first 16 hex of the SHA-256 of the engine's `lock.key`) and `signature` (HMAC-SHA256, hex, keyed with `lock.key`, over the domain tag `mca-lock-v1`, the workspace's real path, and the canonical body: every field but `signature`, object keys sorted, no whitespace). Every read verifies the signature before using anything else in the file. The key never leaves the engine; `--copy` workspaces use the same engine key, and a workspace moved to another path needs `mca init` to rebuild its record.

```json
{
  "schema": 1,
  "engineVersion": "<id>",
  "entries": [
    {
      "path": "<workspace-relative path>",
      "mode": "created",
      "sha256": "<hex>",
      "target": null,
      "keys": null,
      "prior": null,
      "backup": null
    }
  ],
  "inputs": { "<workspace-relative path>": "<hex>" },
  "thirdParty": [
    {
      "name": "<skill>",
      "repo": "<owner/repo>",
      "commit": "<sha>",
      "license": "<spdx>",
      "files": ["<workspace-relative path>"],
      "hashes": { "<workspace-relative path>": "<hex>" }
    }
  ]
}
```

| Field    | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`   | `created` (kit made the file), `merged` (managed block or JSON keys inside a shared file), `linked` (symlink), `copied` (copy fallback, refreshed on upgrade).                                                                                                                                                                                                                                                                                                                                                                                              |
| `sha256` | Hash at last write; `null` for links, and for an entry journaled by an install that was interrupted (rerun `init` to settle it). A `null` copy counts as clean only when it matches the payload. `upgrade` replaces a file only when its current hash still equals this; otherwise it writes `.upgrade/<path>.new`.                                                                                                                                                                                                                                         |
| `target` | Link destination for `linked`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `keys`   | For `merged` JSON: the dotted key paths or hook command strings the kit owns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `prior`  | The value of each owned key before the kit set it. Restored on `uninstall` only, and only for `autoMemoryEnabled` (boolean), `enableAllProjectMcpServers` (`false`) and `enabledMcpjsonServers` (string list already present in the file). Everything else, including every `mcpServers.*` and `.agents/hooks.json` key, `enableAllProjectMcpServers: true`, `permissions.*` and `hooks.*`, is printed as an "Add this to <file> by hand" snippet; a key the kit stops owning during `init`, `upgrade` or `connectors` is removed and printed the same way. |
| `backup` | Path under `.agents/.backup/` of the original file, when one pre-existed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

`inputs` maps each sealed folder input to its SHA-256 (see folder-supplied configuration below). It is optional: a lock from 0.1.0 has none, verifies, and seals nothing.

`thirdParty.hashes` maps each installed file to its SHA-256 at install time. `uninstall`, `skills remove` and `skills update` keep a third-party folder that has changed, gained a file, or has no `hashes` at all, unless `--force` is given.

Lock trust: a missing, wrong-key, wrong-workspace or hand-edited signature stops the command with `LOCK_UNTRUSTED` and one line, "this install record was not written by the kit on this machine; run `mca init` to rebuild it"; nothing is touched. `mca init` treats such a record as absent (it never trusts its `prior` or `backup`), prints a note and writes a fresh signed one. A symlinked lock stops the command with `LOCK_SYMLINK`. `doctor` reports the result as `lock-signature`. The workspace-side `agency.mjs doctor` and the memory gate share the verify-only code in `payload/core/lib/lock-verify.mjs` and read only a verified record; an unverified one counts as absent, and `doctor` reports `lock-signature` FAIL.

Lock validation (second layer, after the signature): every read of the lock checks it before anything is touched, and a violation stops the command with `LOCK_INVALID`.

- Entry paths are relative POSIX paths the kit owns: the block files, the generated role files, the JSON documents, `.agents/core`, `agency-*` skill links and `.agents/.upgrade/`.
- The mode must fit the path: `linked` and `copied` only on link paths, `created` or `merged` on block files and JSON documents, `created` only on role files, checked by shape (any role name under the harness role folders), so deleting an overlay role or a kit version dropping a role never invalidates the record. Removal safety is the `generated-by` marker below.
- `backup` has the shape `.agents/.backup/<stamp>/<path>` of the same entry.
- `keys` and `prior` name only keys the kit can own, never a prototype segment, and automatic `prior` values have the right type.
- A third-party entry has a skill name, `files` inside `.agents/skills/<name>/` or at `.claude/skills/<name>`, a valid `owner/repo` and a 40-hex `commit`.

Core ownership: `.agents/core` must be the kit link into this engine's `current/payload/core`, or a copy the lock records whose tree hash equals it. An unrecorded copy, even an identical one, is rewritten by the kit and then recorded; it is never recorded as found. Anything else (a folder or link that came with the workspace) stops `init` and `upgrade` with `CORE_FOREIGN` before any hook entry is written; `init --force` moves it to `.agents/.removed/<stamp>/core` and links the kit's. `mca` forwarding never runs the workspace path: it spawns `<engine>/versions/<id>/payload/core/bin/agency.mjs` after the current version is verified against its `MANIFEST.json`. `doctor` fails the `core` check when `.agents/core` does not resolve to the engine's current core (or a clean copy of it).

Rebuild: with no trusted record, `init` recognises the kit's own leftovers: a link whose target ends in `current/payload/core` or `current/payload/skills/<name>` (also when it dangles after a move) is relinked, an unrecorded folder whose tree hash equals the payload is rewritten from the engine and then recorded, never adopted as found, a block file whose only content is the managed block and a JSON document holding only kit-owned keys are recorded `created`, so `uninstall` leaves only `.agents/{kit.json,overlay,memory,state}`. `init` also drops registry paths that no longer exist, and exits 1 when it skipped a path the kit does not own.

Links: no path the kit reads or writes may pass through a symbolic link inside the workspace; a link in the path stops the command with `LINK_IN_PATH` (`DANGLING_LINK` for a broken one, `OUTSIDE_ROOTS` for a followed link that leaves the workspace). Copying a folder that contains a link stops with `LINK_IN_TREE`. These kit-owned files must be plain files: `.agents/kit.json`, `.agents/kit.lock.json`, `.agents/hooks.json`, `.mcp.json`, `.claude/settings.json` and `.claude/settings.local.json`. A link there stops with `LINK_IN_PATH`; a folder or other special file stops with `NOT_A_FILE`. `.agents/memory`, `.agents/state`, `.agents/overlay`, its `rules` and `roles` folders and the `.md` files in them follow the same rule. `doctor` reports a failure as `kit-links`, and a bare `mca doctor` finds a folder whose `.agents/kit.json` is a link and reports it.

Kit folders in git: `.agents` and `.claude` must not hold a git repository of their own, and no repository the search finds may set `core.worktree` into them. `init` and `doctor` stop with `KIT_DIR_IN_GIT` (`kit-git`). The kit's own subfolders (`.claude/agents`, `.claude/skills`, `.claude/commands`, `.agents/core`, `.agents/agents`, `.agents/skills`, `.agents/overlay`) are searched deeply and stop with `KIT_DIR_SCAN_LIMIT` above 5000 entries; every other folder in `.agents` and `.claude` is checked for a `.git` one level down only, so a large `.claude/plans` costs nothing. The `core.worktree` search is an early warning, not a guarantee: it reads at most 20,000 folders within 8 levels of the workspace, skips `node_modules`, goes 3 levels into a repository, reads each config with `git config --file` (when git is missing it refuses a worktree or include line it cannot parse) and recognises bare-layout git folders. When it stops at a bound, `doctor` warns (`KIT_SCAN_PARTIAL`); a repository beyond a bound or inside `node_modules` is not seen. What the kit promises instead is to notice the consequence: hooks run guard-only, with one line saying why at session start, when `.agents/kit.json` or an overlay file differs from the digests sealed in the signed lock, when the lock is missing or not signed by this engine, or when a copied `.agents/core` differs from the copy the lock records; `doctor` fails (`inputs-sealed`, `core`). In copy mode the hook check is run by the copied core itself, so it catches drift, not a core replaced by hostile code; `mca doctor`, run from a release, is the check that does.

Vouched code: the engine runs only code this release vouches for, meaning the release's own files or a release whose aggregate hash `payload/core/releases.json` lists. `installedVersions` in `engine.json` is a hint for messages only. Rollback to any other version stops with `VERSION_UNVOUCHED`; so do a forwarded command and the sync step when the current version is not vouched. A version is checked file by file with `lstat`: a link or special file anywhere inside it, `MANIFEST.json` included, a file with more than one hard link, and (outside Windows) a file with any write bit all count as drift. `init` and `upgrade` over an engine whose current version, or any stored version, this release does not vouch for replace `lock.key`, clear `workspaces.json`, and once the engine has switched move every stored version this release does not vouch for from `versions/` into `quarantine/`, then print the versions and the cleared workspaces. Locks signed with the old key then read as untrusted (`LOCK_UNTRUSTED`) and `mca init` rebuilds each one once, in every workspace including the one that ran the command. Any unvouched version present in `versions/` rotates the key, with no signed state kept; a quarantined version is never listed or run, and `quarantine/` keeps the 3 newest. The `init` plan lists the versions and says applying replaces the key; `upgrade` says the same and asks before rotating unless `--yes`. A kit developer reinstalling an edited checkout rotates every time, so local checkouts use a separate engine (`MCA_ENGINE_HOME=<dir>`). An unmovable version stops the command with `QUARANTINE_FAILED`, an unreadable one with `VERSION_CONFLICT`. `doctor` reports `engine-drift` and `engine-vouched`; an unvouched current version fails, a newer one unknown to the running release included (run `mca doctor` from that release).

Folder-supplied configuration: every input the kit reads from the folder (`.agents/kit.json`, `.agents/overlay/rules/*.md`, `.agents/overlay/roles/*.md`) is either sealed or shown. The lock carries `inputs`, a map of those paths to SHA-256 digests, written by `init` once the plan is accepted and covered by the lock signature (a lock without `inputs`, as written by 0.1.0, still verifies and simply seals nothing). The plan lists every difference between an unsealed `kit.json` and the shipped defaults, plus each unsealed overlay file, each tagged `runs a command`, `weakens a gate`, `changes a source or instructions` or `setting`. With `--yes`, any item that is not a plain `setting` is refused (`KIT_JSON_UNTRUSTED`) unless `--trust-kit-json` is also given; interactively, `init` asks a second question, `Use these settings from this folder?`, whose default is No. A connector or skill entry that reuses a shipped name with another command or source is never honored without trust. `.mcp.json` holds enabled connectors only, and the kit owns approval (`enabledMcpjsonServers`) for every connector name it knows, so a folder cannot pre-approve one. `init` seals exactly the inputs the plan showed (`plan.surface.inputs`); when one changes after the plan was shown, `init` stops with `INPUTS_CHANGED` and writes nothing. A catalog skill pinned to another commit than the catalog's is tagged `changes a source or instructions`; `mca skills update` re-seals a sealed `kit.json`, so it keeps working. every change under `gates.*` (switching a gate on excepted), `harnesses.*.enabled: false` and every `tools.*` change are tagged `weakens a gate`. `kit.json` may not use the keys `__proto__`, `constructor` or `prototype` at any depth (`KIT_INVALID`). `doctor` fails `inputs-sealed` when an input differs from its sealed digest (a warning when there is no lock yet), because hooks run guard-only until `init` reviews it; a lock without `inputs` therefore needs one `mca init`. `init --copy` with a non-default engine warns, and `doctor` warns (`hook-trust`) when hooks would run guard-only without `MCA_ENGINE_HOME` in the harness environment.

`uninstall` restores a JSON document from its backup only when the backup differs from the current file in kit-owned keys alone, and writes the backup's bytes only when they are canonical JSON (2-space indent, trailing newline); otherwise it writes the canonical rendering of the restored value. When the backup does not qualify it removes the kit keys from the current file. A role file (`.claude/agents/*.md`, `.agents/agents/*/agent.md`) is removed only when its frontmatter carries the kit's `generated-by` marker, hash or `--force` notwithstanding. With `--force`, a third-party skill loses only the files its entry lists, a forced copy removal moves the copy, and an edited generated role file is moved aside instead of deleted; all go to `.agents/.removed/<stamp>/<path>` (printed, never purged by `uninstall`) instead of being deleted. It refuses to run without a lock (`LOCK_MISSING`) while any kit file remains (a managed block, `.agents/core`, `.agents/agents`, `.agents/hooks.json`); with none left it prints `Nothing to uninstall.` and exits 0.

The lock is written to `kit.lock.json.tmp` (mode 0600) and renamed over the old file.

## 6. Merged JSON files

JSON is parsed, the kit's own entries removed, fresh ones appended, everything else and the key order kept, 2-space indent, trailing newline. Unparseable JSON (for example with comments) is left alone and the snippet printed for manual paste.

| File                    | Kit-owned content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.claude/settings.json` | Hook entries found by the shell-form command containing `.agents/core/bin/agency.mjs" hook` or by an exec-form `args` list whose first item ends with `.agents/core/bin/agency.mjs` and whose second is `hook` (never duplicated, user entries untouched, replaced in place); `autoMemoryEnabled: false` when `memory.claudeAutoMemory` is `"off"`; `enableAllProjectMcpServers: false`; `enabledMcpjsonServers` from enabled connectors. Prior values of the three keys are kept in the lock; `uninstall` restores them under the rules of section 5. |
| `.mcp.json`             | One server per enabled `connectors` entry; a disabled one is not written, and the file is not written when none is enabled. User servers untouched.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `.agents/hooks.json`    | Top-level groups named `agency-<event>` (`agency-pre-tool`, `agency-post-tool`, `agency-prompt`, `agency-stop`, `agency-session-start`); other groups are the user's and stay. Re-syncs and upgrades write identical bytes.                                                                                                                                                                                                                                                                                                                            |

Claude hooks: `PreToolUse` (matcher: the write, edit, shell and ask tool names of the adapter, which for shell are `Bash`, `PowerShell` and `Monitor`, plus `mcp__.*`; MCP calls are normalized generically: string arguments named like a path become paths, `content`/`text` become content, `command` becomes a command), `PostToolUse` (write and edit tools), then `UserPromptSubmit`, `Stop`, `SessionStart` without a matcher, each with `timeout: 5`. Antigravity: `PreToolUse` (same kinds), `PostToolUse` (write and edit tools) and `PostInvocation` (no matcher) both run `post-tool`, `PreInvocation` runs `prompt`, `Stop`, `SessionStart`; tool events use `matcher` + `hooks`, the others are flat entries.

Generated hook commands: Claude, in exec form on every OS (no shell, needs Claude Code 2.1.139 or newer; `mca doctor` warns on an older one), `{ "type": "command", "command": "node", "args": ["${CLAUDE_PROJECT_DIR}/.agents/core/bin/agency.mjs", "hook", "--harness", "claude", "--event", "<event>"], "timeout": 5 }`; a 0.1.0 shell-form entry is replaced in place by the next init or upgrade; Antigravity `node ./core/bin/agency.mjs hook --harness antigravity --event <event>`, relative to `.agents/`. No machine path is written, and the commands stay byte-stable across upgrades.

## 7. Managed block markers

Markdown files (`AGENTS.md`, `CLAUDE.md`) hold one managed block:

```
<!-- agency:begin -->
...generated...
<!-- agency:end -->
```

1. Each marker sits alone on its own line, exactly one pair per file.
2. The block is appended when absent and replaced in place when present; text outside the pair is never touched.
3. Unbalanced or duplicated markers: the installer refuses to write the file and reports it.
4. Content inside is regenerated from source only: no timestamps, dates or status, so two `sync` runs on an unchanged source are byte-identical.
5. `uninstall` strips the block; a file left empty and recorded as `created` is removed.
6. A file that uses CRLF line endings keeps them: the block is written with the file's own line ending.

JSON files carry no marker (section 6). Generated files carry the `generated-by` frontmatter key.

## 8. Skills and third-party catalog

Kit skills live once in the engine under `payload/skills/<name>/SKILL.md`, are linked into `.agents/skills/agency-<name>` and from there into `.claude/skills/`. A `SKILL.md` has frontmatter `name` and `description`; `description` is at most 200 characters.

Third-party skills are never bundled. The engine ships a catalog, `payload/core/skills-catalog.json`:

```json
{
  "schema": 1,
  "skills": [
    {
      "name": "<skill name>",
      "repo": "<owner/repo>",
      "path": "<folder inside the repo>",
      "license": "<spdx id>",
      "stacks": ["<stack tag>"],
      "commit": "<40-hex commit>",
      "autoInstall": true
    }
  ]
}
```

| Field         | Rule                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Kebab-case; the installed folder name. Unique across catalog and workspace entries (workspace entries win).                  |
| `repo`        | `owner/repo` on GitHub.                                                                                                      |
| `path`        | Folder inside the repo holding `SKILL.md`; must not contain `..` or start with `/`.                                          |
| `license`     | SPDX id, printed before install.                                                                                             |
| `stacks`      | Stack tags: `expo`, `react-native`, `web-ui`, `ui`. Detected from child repositories.                                        |
| `commit`      | Exact 40-hex commit the files are fetched at; installed files keep working offline.                                          |
| `autoInstall` | `true`: installed when any tag in `stacks` is detected in the workspace. `false`: installed only by `mca skills add <name>`. |

Workspace entries in `kit.json` `skills.thirdParty.entries` use the same shape. Installed skills are recorded in `kit.lock.json` `thirdParty`; `mca skills remove` and `uninstall` delete only those.

## 9. State folders

All under `.agents/`, seeded from `payload/workspace/state/` and created by `init`, read and written by every agent and both harnesses. `uninstall` and `upgrade` never touch them.

| Folder                  | Holds                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `state/plans`           | Technical plans.                                                                           |
| `state/plans/reference` | Contracts and specs handed in.                                                             |
| `state/human-plan`      | `<topic>/` plain-language mirror: README, flows, CHECKLIST, FINDINGS, next-paths, TESTING. |
| `state/reports`         | Progress, QA, ship and audit reports.                                                      |
| `state/docs`            | Durable guides.                                                                            |
| `state/references`      | `<topic>/` pasted screenshots, mockups, assets.                                            |
| `state/scripts`         | The workspace's own scripts.                                                               |

One kebab-case topic name is used across plans, human-plan and references. Agents open only the files they are pointed to, never a whole folder.

## 10. Frontmatter subset

Parsed by `payload/core/lib/frontmatter.mjs`, no dependencies. A file starts with `---` on line 1 and the block ends at the next line that is exactly `---`; everything after is the body, kept verbatim. A file not starting with `---` has no frontmatter.

| Form         | Example                        | Result                                  |
| ------------ | ------------------------------ | --------------------------------------- |
| Scalar       | `name: planner`                | string                                  |
| Typed scalar | `rev: 3`, `a: true`, `a: null` | integer, boolean, null                  |
| Quoted       | `a: "true"`, `a: 'it''s'`      | string (double quotes are JSON strings) |
| Inline list  | `tools: [read, search]`        | list of scalars                         |
| Block list   | `tools:` then `- read`         | list of scalars                         |

Everything else is an error with a line number: nested maps, nested lists, duplicate keys, indented keys, comments, multi-line scalars, anchors. Decimals stay strings. A key with no value and no list items is the empty string. `stringifyFrontmatter` writes the same subset (lists always inline) and quotes any string that would otherwise parse as something else, so parse and stringify round-trip.

## 11. Hooks

`agency.mjs hook --harness <id> --event <event>` reads stdin, normalizes it, resolves the workspace from the event cwd, runs the enabled gates, and writes the harness's own output. The harness is passed explicitly; it is never sniffed.

Normalized event:

```json
{
  "harness": "claude",
  "event": "pre-tool",
  "tool": "shell",
  "paths": [],
  "command": "",
  "content": "",
  "prompt": "",
  "sessionId": "",
  "cwd": "",
  "workspaceRoots": [],
  "workspaceDir": "",
  "transcriptPath": "",
  "harnessEvent": "",
  "lastMessage": "",
  "continuation": false,
  "subagent": false,
  "turnStart": false
}
```

`event` is one of `pre-tool`, `post-tool`, `prompt`, `stop`, `session-start`. `tool` is an abstract tool name from section 4 (`shell`, `read`, `edit`, ...), `ask` for a question to the user, or the harness's own name when there is no mapping. `harnessEvent` is the harness's own event name (it tells Antigravity's PostInvocation from PostToolUse). `continuation` is true on a stop that already continued once, `subagent` on a sub-agent's events, `turnStart` on the first model invocation of a user turn. `paths` are made absolute against `cwd` by the core. Fields that do not apply are empty strings, `false` or empty lists.

The workspace is the nearest trusted `.agents/kit.json` (rule 5 of the link rules) found walking up from `CLAUDE_PROJECT_DIR`, then from `workspaceRoots`, then from the event `cwd`. It is never derived from the location of the script, because the engine is reached through a symlink. An event with no trusted workspace runs only the guard, with the built-in defaults; an unparseable payload or a crashing gate produces no output and exit 0.

| Normalized      | Claude           | Antigravity                                    |
| --------------- | ---------------- | ---------------------------------------------- |
| `pre-tool`      | PreToolUse       | PreToolUse                                     |
| `post-tool`     | PostToolUse      | PostToolUse (queue) and PostInvocation (drain) |
| `prompt`        | UserPromptSubmit | PreInvocation                                  |
| `stop`          | Stop             | Stop                                           |
| `session-start` | SessionStart     | SessionStart                                   |

Gate result: `{ "action": "pass" | "warn" | "ask" | "block", "message": "" }`. The core combines results (`block` beats `ask` beats `warn`; messages of the winning action are joined) and passes one result to the adapter. `ask` asks the user to confirm and is used only by the guard for `git reset --hard` and `git clean -fd`.

| Result  | Claude                                                                                                   | Antigravity                                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `block` | `hookSpecificOutput.permissionDecision: "deny"` with reason; on `prompt` and `stop`, `decision: "block"` | `{ "decision": "deny", "reason": ... }`; on `prompt`, an `errorMessage` step with `terminationBehavior: "terminate"` |
| `ask`   | `hookSpecificOutput.permissionDecision: "ask"` with reason                                               | `{ "decision": "ask", "reason": ... }`                                                                               |
| `warn`  | `hookSpecificOutput.additionalContext` (on `stop`, `systemMessage`)                                      | Queued per session in the OS temp dir, drained on PostInvocation and the next PreInvocation as `injectSteps`.        |
| `pass`  | no output                                                                                                | `{}`; `{ "decision": "allow" }` on `pre-tool` and `stop`, where the docs mark `decision` required.                   |

Antigravity's PreInvocation has no `decision` field. A prompt is held by returning an `errorMessage` step together with `terminationBehavior: "terminate"` (documented example at antigravity.google/docs/hooks), so `stale-chat` blocks there like it does on Claude. It fires on every model invocation, so the gate acts only when `invocationNum` is 0.

Rules: a Claude hook prints nothing when it has nothing to say, an Antigravity hook prints the `pass` JSON above (its docs do not say that empty stdout is valid); gate CLIs print only the first failure; any parse error fails open except an explicit guard deny; a hook has a 5 second budget.

Windows hooks: a Git Bash path such as `/c/work/x` or `/cygdrive/c/...` is turned into `C:/work/x` before the guard compares it. A PowerShell shell call is read by a separate checker that covers redirects, the common write cmdlets and aliases, nested `powershell`/`pwsh` (a first positional argument counts as `-Command`), `bash -c` and `cmd /c` (a small reader for `rd`, `rmdir`, `del`, `erase`, `move`, `ren`, `copy` and redirects), `New-Item -Name`, `Rename-Item -NewName`, `Expand-Archive` and `-OutFile`; `Invoke-Expression`, `Invoke-Command`, `Start-Process`, `New-PSDrive`, `-File`, `-CommandWithArgs`, `[...]::` static calls, provider paths such as `FileSystem::` and a write or delete fed only by the pipeline always get `ask`, as does a command it cannot read (encoded, variables or subexpressions as a write target, an unnamed command). Both guards refuse to remove, move or rename a kit folder (`.agents`, `.agents/core`, `.agents/skills/agency-*`, `.claude`) or any folder above one. On Windows, trailing dots and spaces and `:stream` suffixes are stripped before a path is matched, and a path that points back at this machine (`\\localhost\`, `\\?\`, `\\.\`) gets `ask`; in Git Bash a word with an unquoted backslash is checked both ways (the backslash kept and dropped) and the stricter verdict wins. `.cmd` and `.bat` tools the kit spawns go through `cmd.exe` only after every argument is checked for characters `cmd.exe` would interpret. File operations on Windows retry for up to one second on `EPERM`, `EBUSY` and `EACCES`.

Temp state: `$TMPDIR/agency-hooks-<uid>/` (`os.tmpdir()` without `TMPDIR`), created `0700`, or `AGENCY_HOOKS_DIR` when set. On Windows `TMPDIR` is ignored (Git Bash exports `/tmp`, which is a shared folder there) and the folder is `os.tmpdir()/agency-hooks`, inside the user's own temp folder. Before use the default folder is checked: it must be a real directory (not a symlink), owned by the current user, with no group or other permission bits; otherwise the queue and stale-chat state are skipped and the test slot runs the command without the slot and prints a line to stderr. Temp files are created exclusively with mode `0600`. It holds the Antigravity warning queue (one `<session>~<time>.warn` file per message, deduplicated, claimed by rename when drained), the stale-chat state (`<session>.stale-chat.state.json`) and the test-slot lock. Queue and state files older than 24 hours are removed on the next write.

Gate CLIs and helpers:

| Command                                                                    | Behavior                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agency.mjs gate comments [--diff <repo> [base]]`                          | Scans the lines the branch adds in `<repo>` (default the repository of the current folder) (against `base`, default the merge-base with the default branch, plus uncommitted and untracked files). Prints at most 10 findings; exit 0 clean, 1 findings, 2 bad input. |
| `agency.mjs test-slot [--workspace <dir>] [--timeout <s>] -- <command...>` | One test run at a time per workspace across sessions. Waits for the slot (default 30 minutes, then exit 75), runs the command and passes its exit code through. A lock whose pid is dead or whose heartbeat is older than 5 minutes is broken.                        |

Guard details: the engine directory is the resolved `MCA_ENGINE_HOME`, the default engine and the engine of the running core, all realpath-resolved, so a write through any symlink into it is denied. Shell checks cover recursive `rm` of `/`, home, the workspace, a child repository or a parent of them (including `.` and glob tails), force pushes and deletes of `protectedBranches` (including `+branch` refspecs, `refs/` and `heads/` prefixes on any ref, `-c remote.<name>.push=+...` and `-c push.<key>=+...` settings, `--delete`, `-d`, `:branch` and the current branch when no refspec is given), `DROP DATABASE`/`DROP SCHEMA`, `git init` of a `noGitInit` folder, redirects and common writers (`rm`, `mv`, `tee`, `touch`, `chmod`, `truncate`, `sed -i`, the destination of `cp`/`install`/`rsync`/`ln`) aimed at read-only paths, and the script of `bash -c`. Limits: a call that names more than 64 paths, a path over 4096 characters or 256 segments, or (shell) a path token over 4096 characters gets `ask`, and per-path loops stop at a 1.5 second budget with `ask`, well inside the 5 second hook budget. On macOS and Windows protected patterns and the engine directory are compared case-insensitively against the on-disk spelling (`realpath.native`, non-existent tail lower-cased). Shell redirections include `>|`, `&>` and `&>>`. A push destination of `HEAD` or `@` is resolved with `git symbolic-ref --short HEAD`; unresolved (detached, not a repository) asks. MCP tools count as reads only when the name after the last `__` is one read verb (`read`, `get`, `list`, `search`, `find`, `view`, `stat`, `describe`, `fetch`, `show`, `query`) followed by plain nouns, with no joiner (`and`, `or`, `then`, ...) and none of the write words (write, edit, delete, remove, create, move, update, patch, set, save, put, insert, replace, rename, copy, append, upload, download, apply, commit, exec, run, install, mkdir, mk, make, store, overwrite, truncate, import, export, `to_file`), and also when any `content`, `text`, `contents` or `new_string` argument is non-empty or any argument is named like a destination (`dest`, `destination`, `output`, `out`, `save`, `target`, `write`, `to_path`, `to_file`). Built-in read-only paths include `.agents/.removed/**`. `engine.json` and `workspaces.json` are read-only at the workspace root, directly under `.agents/` (kit territory), and in any folder that is engine-shaped (it holds a `versions/` folder, or an `engine.json` carrying the kit marker); a project file with those names elsewhere (`alpha/src/engine.json`) stays writable, and writing an `engine.json` whose content carries the kit marker is refused anywhere. The refusal for `.mcp.json`, `.claude/settings*.json`, `.agents/kit.json` and `.agents/hooks.json` says the kit manages the file and points to `mca connectors on|off`; engine and core paths keep the engine message. The push guard reads the command line only: it does not follow git aliases or a persistent `git config remote.<name>.push`. Secret checks cover private key blocks, AWS, GitHub, Stripe-style, Google and Slack tokens, and assignments of secret-named variables in `.env*` files other than `.example`, `.sample` and `.template`.

## 12. Adapter seams

Adding a harness touches two modules and `kit.json` `harnesses`; the gates and the core do not change.

Compiler target, `payload/core/lib/compiler/targets/<id>.mjs`:

| Export                     | Contract                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------- |
| `id`                       | Harness id, matching the `kit.json` key.                                                              |
| `renderRole(role, config)` | Returns `{ path, content }` for one resolved role; applies the tier, effort and tool maps.            |
| `renderHooks()`            | Returns the harness's kit hook entries (Claude: `hooks` by event; Antigravity: groups by name).       |
| `entrypoints(config)`      | Returns `{ files: [{ path, block }], links }`: harness-specific managed-block files and link folders. |

Hook adapter, `payload/core/lib/hooks/adapters/<id>.mjs`:

| Export                  | Contract                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `id`                    | Harness id.                                                                           |
| `events`                | Map from the harness's event names to normalized events.                              |
| `normalize(stdin, env)` | Parses the harness payload into the normalized event, or returns `null` to fail open. |
| `emit(result, event)`   | Returns the stdout string for a gate result.                                          |
| `passOutput(event)`     | The stdout for an event with nothing to say; also used when the hook fails open.      |
| `toolsFor(kinds)`       | Tool names of the given kinds, used for the generated hook matchers.                  |

Only Claude and Antigravity ship in v1.

## 13. Conditional lines in rule sources

Rule files under `core/rules/` and `overlay/rules/` may gate lines on a `kit.json` boolean key path with a pair of marker lines, each alone on its line:

```
<!-- if rules.git.branchPerTask -->
...lines kept only when the key is true...
<!-- /if -->
```

The compiler drops the pair and its content when the key is false or missing, and drops only the pair when true. Pairs do not nest. A rule file named by a whole-file toggle (`rules.memory.enabled`, `replyShape.enabled`) is skipped entirely when off. The markers never reach the compiled block. Blank lines directly inside a pair are dropped with it, a blank line touching a pair between two list items is dropped so the list stays tight, and a blank run left where a false pair was removed collapses to one blank line.

## 14. Memory store

`agency.mjs memory <command>`, implemented in `payload/core/lib/memory/`. The workspace is `--workspace`, else the nearest trusted `.agents/kit.json` (rule 5 of the link rules). Markdown files and a derived index only: no search command, no other index, no service.

```
.agents/memory/
  MEMORY.md
  entries/<slug>.md
  journal.jsonl
  .lock
```

| Command                                                                                       | Behavior                                                                                                                                            |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memory add --name <t> --description <t> --type <type> [--body <t> \| --body-file <path\|->]` | Creates `entries/<slug>.md` (slug from the name) with an exclusive open; a clash appends `-2`, `-3`. Prints the slug.                               |
| `memory update <slug> --rev <n> [--description <t>] [--type <type>] [--body-file ...]`        | Under the lock: refuses unless the entry is still at `rev` `n`, writes a temp file and renames it over the entry, rev + 1. Prints `<slug> rev <n>`. |
| `memory supersede <slug> --name <t> --description <t> --type <type> [--body ...]`             | Creates the new entry with `supersedes: <slug>` and marks the old one `status: superseded`, under the lock. Prints the new slug.                    |
| `memory list`                                                                                 | Prints `MEMORY.md` (rebuilt first when an entry is newer).                                                                                          |
| `memory rebuild`                                                                              | Regenerates `MEMORY.md` from the entry files. Prints `rebuilt <n> entries`.                                                                         |

Common options: `--workspace <dir>`, `--author <role>`, `--harness <id>`, `--session <id>` (env fallbacks `AGENCY_AUTHOR`, `AGENCY_HARNESS`, `AGENCY_SESSION`). `--body-file -` reads stdin. Success prints one line; failure prints the first error on stderr and exits 1; bad arguments exit 2.

| Item            | Contract                                                                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Entry           | Frontmatter (section 10): `name`, `description`, `type` (`rule`, `fact`, `decision`, `gotcha`, `preference`), `status` (`active`, `superseded`), `supersedes`, `created`, `updated`, `rev`, `author`, `harness`, `session`; then the body. |
| Slug            | Lower-case letters, digits and hyphens, 60 characters at most. A slug that is a Windows device name (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`) gets `-note` appended.                                                      |
| Limits          | `name` 80 characters, `description` 200 and one line, name + description + body 2048 bytes. Content matching the guard's secret patterns is refused.                                                                                       |
| `MEMORY.md`     | Derived, never hand-edited: `- [Title](entries/<slug>.md) — description` per active entry, newest `updated` first, 200 lines at most. Rebuilt under `.lock`, written by temp file and rename.                                              |
| `.lock`         | Section 1's lock, age limit 10 s, wait up to 30 s.                                                                                                                                                                                         |
| `journal.jsonl` | One JSON line per write (`t`, `op`, `slug`, `rev`, `author`, `harness`, `session`, `supersedes`), appended with `O_APPEND`, under 4096 bytes. Provenance, not truth.                                                                       |
| Hand-written    | An entry file written without Node is indexed by the next `rebuild`; a file that does not parse is skipped. Missing frontmatter fields fall back to the slug and the file time.                                                            |
| Session start   | The memory gate runs `rebuild` when any entry is newer than `MEMORY.md` (or the index is missing); silent otherwise. Skipped when `rules.memory.enabled` is `false`.                                                                       |

## 15. `doctor`

`mca doctor` and `node .agents/core/bin/agency.mjs doctor` print one line per check (`OK`, `WARN`, `FAIL`) and exit 1 on any `FAIL`. The workspace checks live in `payload/core/lib/doctor/` and run in both: engine version against the lock, links and copies, generated files against the lock, `AGENTS.md` budget, `@AGENTS.md` import, kit hook entries in `.claude/settings.json` (`hooks-claude`) and `.agents/hooks.json` (`hooks-antigravity`), Claude auto memory off, connectors wired, memory folder health (`memory`: index older than its entries, stale `.lock`) and the Claude Code version for exec-form hooks (`claude-version`; `mca init` prints the same warning at its end). `mca doctor` adds the engine checks that need the installer: permissions, `MANIFEST.json` drift, registry, git work tree, harness detection, the lock signature (`lock-signature`), sealed inputs (`inputs-sealed`), vouched engine code (`engine-drift`, `engine-vouched`), links in kit paths (`kit-links`), git repositories in kit folders (`kit-git`), hook trust (`hook-trust`) and the engine location (`engine-location`: on Windows an engine outside the user profile or inside OneDrive warns).
