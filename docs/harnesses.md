# Harness support

v1 supports Claude Code and Antigravity. The other harnesses are researched and kept behind an adapter seam; none of them is built.

Facts verified 2026-12-01. Harnesses change fast; check their docs before relying on a detail.

## v1

| Harness                  | Always-on file                                                                         | Skills                                                      | Agents                                                                                 | Hooks                           |
| ------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------- |
| Claude Code              | `CLAUDE.md`, with `@path` imports. `AGENTS.md` is read only when no `CLAUDE.md` exists | `.claude/skills/<name>/` only; `.agents/skills` is not read | `.claude/agents/<name>.md` (`model`, `effort`, `tools`)                                | `.claude/settings.json` `hooks` |
| Antigravity (app, `agy`) | `AGENTS.md`, `GEMINI.md`, `.agents/rules/*.md`; 24 KB cap per file                     | `.agents/skills/<name>/SKILL.md`                            | `.agents/agents/<name>/agent.md` (`model`, `effort`, `mainAgent`, `subagent`, `tools`) | `.agents/hooks.json`            |

### What the kit writes

| Part      | Claude Code                                                       | Antigravity                             |
| --------- | ----------------------------------------------------------------- | --------------------------------------- |
| Always-on | `CLAUDE.md` block: `@AGENTS.md`, then `@.agents/memory/MEMORY.md` | `AGENTS.md` block                       |
| Agents    | `.claude/agents/<name>.md`                                        | `.agents/agents/<name>/agent.md`        |
| Skills    | `.claude/skills/<name>` links to `.agents/skills/<name>`          | `.agents/skills/agency-<name>` (native) |
| Settings  | `.claude/settings.json` (merged), `.mcp.json`                     | `.agents/hooks.json` (kit-owned)        |
| Models    | `opus`, `sonnet`, `haiku` per tier                                | `pro`, `flash`, `flash_lite` per tier   |
| Effort    | `low`, `medium`, `high`, `xhigh`                                  | same, with `xhigh` mapped to `high`     |

An empty tier in `kit.json` omits `model`, so the agent inherits the session's model.

### Hook events

| Normalized      | Claude Code      | Antigravity                                    |
| --------------- | ---------------- | ---------------------------------------------- |
| `pre-tool`      | PreToolUse       | PreToolUse                                     |
| `post-tool`     | PostToolUse      | PostToolUse (queue) and PostInvocation (drain) |
| `prompt`        | UserPromptSubmit | PreInvocation                                  |
| `stop`          | Stop             | Stop                                           |
| `session-start` | SessionStart     | SessionStart                                   |

How a gate result reaches each harness:

| Result  | Claude Code                                                                         | Antigravity                                                      |
| ------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `block` | `permissionDecision: "deny"` with a reason; on prompts and stop `decision: "block"` | `{ "decision": "deny", "reason": ... }`                          |
| `ask`   | `permissionDecision: "ask"`                                                         | `{ "decision": "ask", "reason": ... }`                           |
| `warn`  | `additionalContext` (`systemMessage` on stop)                                       | queued, then injected as `injectSteps` after the next invocation |
| `pass`  | no output                                                                           | `{}`; `{ "decision": "allow" }` on pre-tool and stop             |

Antigravity's PostToolUse can only return `{}`, which is why warnings go through a queue. PreInvocation has no `decision` field: a prompt is blocked with an `errorMessage` step plus `terminationBehavior: "terminate"`. The checklist gate blocks the Claude Stop event once (never when `stop_hook_active`); Antigravity's Stop hook cannot hold the turn, so the same message is queued and injected on the next invocation. The hook core ships as `agency.mjs hook`; the adapter contract is in [contracts.md](contracts.md) section 11.

### Windows

| Part                | Claude Code                                                                                                                                          | Antigravity                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Hook command        | Exec form (`command: node`, `args`), no shell, on every OS. Needs Claude Code 2.1.139 or newer; `mca doctor` checks it.                              | `node ./core/bin/agency.mjs hook ...`              |
| Shell tools guarded | Bash (Git Bash paths such as `/c/...` are read as `C:/...`), PowerShell and Monitor                                                                  | Same checker; Antigravity on Windows is unverified |
| PowerShell guard    | A subset: redirects, write and delete cmdlets, nested shells, `cmd /c`. Anything it cannot read gets `ask`.                                          | n/a                                                |
| Skills and `core`   | Copies, refreshed by `mca upgrade`. Third-party skills are not linked on Windows, so Claude Code does not see them; copies come in the next release. | Copies                                             |

## Later

Not built. Each needs one compiler target and one hook adapter (the seam in [contracts.md](contracts.md) section 12); the gates and the core do not change.

| Harness    | Always-on                                       | Skills                       | Agents                      | Hooks                                                                       |
| ---------- | ----------------------------------------------- | ---------------------------- | --------------------------- | --------------------------------------------------------------------------- |
| Codex CLI  | `AGENTS.md`                                     | `.agents/skills`             | `.codex/agents/<name>.toml` | `.codex/hooks.json`, Claude-shaped; hooks need trust and re-trust on change |
| Gemini CLI | `GEMINI.md`; `AGENTS.md` via `context.fileName` | `.agents/skills`             | `.gemini/agents/<name>.md`  | `.gemini/settings.json`; events renamed (BeforeTool, AfterTool, ...)        |
| Cursor     | `AGENTS.md`, `.cursor/rules/*.mdc`              | to verify                    | `.cursor/agents/*.md`       | `.cursor/hooks.json`, camelCase events, `permission` field                  |
| OpenCode   | `AGENTS.md`                                     | `.agents/skills` (to verify) | `.opencode/agents/*.md`     | JS plugins, not JSON hooks                                                  |

## The seam

Compiler target `payload/core/lib/compiler/targets/<id>.mjs` exports `id`, `renderRole`, `renderHooks` and `entrypoints`. Hook adapter `payload/core/lib/hooks/adapters/<id>.mjs` exports `id`, `events`, `normalize` and `emit`. Add the harness id to `kit.json` `harnesses`.
