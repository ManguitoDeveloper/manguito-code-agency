# Contributor guide

## Layout

| Path         | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install.sh` | POSIX-only installer (Windows uses the npx line); runs `npx` at the pinned tag (`MCA_INSTALL_SPEC` overrides the package spec)                                                                                                                                                                                                                                                                                                                                                                                  |
| `bin/`       | CLI shim (`mca.mjs`); commands live in `src/cli.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/`       | `cli.mjs` and `installer/` modules (engine, detect, confine, plan, apply, manifest, lock-guard, lock-seal, prior-policy, backup, md-block, json-merge, config, links, uninstall, upgrade, doctor, skills, surface, vouch, kit-safety, engine-location); `src/node-version.mjs` is the Node check; the `current` pointer, file retries and `.cmd` spawning for Windows live in `payload/core/lib` (`engine-current`, `fs-retry`, `spawn-command`)                                                                |
| `docs/`      | Contracts, harness notes and the upgrade guide from a hand-made setup                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `scripts/`   | Maintenance scripts (`genericity-history.mjs`; `release-hash.mjs` hashes a tag for `releases.json`; `guard-root.mjs` wraps the test run and fails if it leaves new entries in the repo root)                                                                                                                                                                                                                                                                                                                    |
| `payload/`   | Engine content: `core/` (roles, rules, `bin/agency.mjs`, `lib/compiler`, `lib/hooks`, `lib/memory`, `lib/doctor`, `lib/canonical-path.mjs`, `lib/hooks/msys-paths.mjs`, `lib/hooks/heredoc.mjs`, `lib/hooks/powershell.mjs`, `lib/hooks/guard-powershell.mjs`, `lib/hooks/guard-cmd.mjs`, `lib/doctor/claude-version.mjs`, `lib/workspace-root.mjs`, `lib/workspace-integrity.mjs`, `lib/lock.mjs`, `lib/lock-verify.mjs`, `lib/workspace-trust.mjs`, `lib/safe-path.mjs`, `releases.json`), `workspace/` seeds |
| `tests/`     | `node:test` suites, `helpers/`, fixtures                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Rules

- pnpm only. Plain `.mjs`, no TypeScript, zero runtime dependencies.
- Gate: `pnpm validate` (eslint, prettier check, `node --test`). Keep it green.
- Zero comments in code and tests. Keep only a non-obvious gotcha, a workaround with its reason, or a `TODO(...)`.
- The repo is public. No personal data, employer or workspace-specific names, home paths, emails or tokens in any tracked file or commit.
- `tests/genericity.local.txt` (gitignored, one regex per line) holds private terms checked by the genericity test; never commit it.
- `pnpm genericity:history` must be clean before any push.
- Commits: conventional messages, no AI attribution, no `Co-Authored-By` trailers.

## Develop

Run a local checkout against a separate engine (`MCA_ENGINE_HOME=<dir>`), never your everyday one. Each edited checkout installs as a `+hash` version no release vouches for, so the next install over it replaces the engine's lock key, clears its workspace list and moves that version into `quarantine/`. The rotation note says so when the running release is a local build.

## CI

`.github/workflows/ci.yml` runs `pnpm validate` on macOS, Linux and Windows (Node 22; Linux also on 24). Windows is tested only there.
