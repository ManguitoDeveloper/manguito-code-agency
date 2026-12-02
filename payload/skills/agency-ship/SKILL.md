---
name: agency-ship
description: Hand a tested change to git. Runs the gate, then commits, pushes or opens a PR only when the owner asks, following the git toggles in kit.json.
---

# Ship

## When to use

The owner has tested the change and asks to commit, push or open a PR. Never earlier.

## Steps

1. Read `rules.git.*` in `.agents/kit.json`. Each toggle that is on applies:
   - `manualTestGate`: no commit until the owner tested and said so.
   - `commitOnlyWhenAsked`: commit and push only on request; push and PR are never bundled into another request.
   - `branchPerTask`: one branch per task in the main checkout, named for the task. No worktrees.
   - `conventionalCommits`: `feat:`, `fix:`, `chore:`, `refactor:`, `docs:`, in English, matching the repo's history.
   - `noAiAttribution`: no co-author trailers, no "generated with" lines in commits, PR titles or PR bodies.
2. Confirm the work is on the task branch of the target repo and not on a protected branch.
3. Run the repo's own gate (`agency-test`). Stop on a failure.
4. Commit only what the plan covers. Check the diff for comments and casts first (`agency.mjs gate comments --diff <repo>`).
5. Push only when asked. Open a PR only when asked, with a body that states what changed, how it was tested and what is deferred.
6. Update the plan status and `CHECKLIST.md` in the same turn.

## Rules

- Never force-push or rewrite shared history without an explicit ask.
- Touch only pull requests the owner authored; report a teammate's, never edit it.
- Check that the base branch has no newer commits before opening the PR, and say so if it does.
