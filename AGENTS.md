# Contributor guide

## Layout

| Path         | Purpose                                                                                                                                                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install.sh` | POSIX installer; runs `npx` at the pinned tag (`MCA_INSTALL_SPEC` overrides the package spec)                                                                                                                                     |
| `bin/`       | CLI shim (`mca.mjs`); commands live in `src/cli.mjs`                                                                                                                                                                              |
| `src/`       | `cli.mjs` and `installer/` modules (engine, detect, confine, plan, apply, manifest, lock-guard, lock-seal, prior-policy, backup, md-block, json-merge, config, links, uninstall, upgrade, doctor, skills)                         |
| `docs/`      | Contracts, harness notes and the upgrade guide from a hand-made setup                                                                                                                                                             |
| `scripts/`   | Maintenance scripts (`genericity-history.mjs`; `guard-root.mjs` wraps the test run and fails if it leaves new entries in the repo root)                                                                                           |
| `payload/`   | Engine content: `core/` (roles, rules, `bin/agency.mjs`, `lib/compiler`, `lib/hooks`, `lib/memory`, `lib/doctor`, `lib/workspace-root.mjs`, `lib/lock.mjs`, `lib/lock-verify.mjs`, `lib/workspace-trust.mjs`), `workspace/` seeds |
| `tests/`     | `node:test` suites, `helpers/`, fixtures                                                                                                                                                                                          |

## Rules

- pnpm only. Plain `.mjs`, no TypeScript, zero runtime dependencies.
- Gate: `pnpm validate` (eslint, prettier check, `node --test`). Keep it green.
- Zero comments in code and tests. Keep only a non-obvious gotcha, a workaround with its reason, or a `TODO(...)`.
- The repo is public. No personal data, employer or workspace-specific names, home paths, emails or tokens in any tracked file or commit.
- `tests/genericity.local.txt` (gitignored, one regex per line) holds private terms checked by the genericity test; never commit it.
- `pnpm genericity:history` must be clean before any push.
- Commits: conventional messages, no AI attribution, no `Co-Authored-By` trailers.
