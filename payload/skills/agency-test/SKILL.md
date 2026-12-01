---
name: agency-test
description: Run the target repo's own validation. Related tests while building, the full gate once at the end by qa-engineer, serialized through the test slot when it exists.
---

# Test

## When to use

While building (related tests) and once after the review fix pass (full gate).

## Steps

1. Find the gate in the target repo's own `package.json` scripts and docs. Never assume another repo's command works there.
2. While building: lint, types and only the tests related to the changed files, using the repo's runner for "related" tests. No full suite.
3. Full gate, once: start `qa-engineer` with the repo, the plan path and the gate commands. It runs them and reports `<command> -> pass | fail at <first failing line>` per command.
4. UI-only changes (copy, colors, spacing) may skip the full gate when the owner has no gate requirement for them.
5. When `.agents/core/bin/agency.mjs` has the `test-slot` command, wrap every test run in it so runs from several sessions never overlap: `node .agents/core/bin/agency.mjs test-slot -- <command>`. It waits for the slot, breaks a stale lock and releases on exit. Without the command, run directly.
6. A failure caused by in-scope product code goes back to the builder. A failure that exists on the base branch, or needs an external service that is missing, is reported as blocked with the exact need.

## Rules

- Never run two full suites at once; check for other running test processes first.
- Print only the first failing line of each command, never full logs.
- Never export `GIT_*` variables in test runs.
