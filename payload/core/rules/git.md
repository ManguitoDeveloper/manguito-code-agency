## Git

<!-- if rules.git.branchPerTask -->

- One task is one branch, named for the task (`feat/<topic>`). Work in the main checkout; never create worktrees.

<!-- /if -->
<!-- if rules.git.commitOnlyWhenAsked -->

- Commit and push only when the owner asks. Push and PR are never bundled into another request.

<!-- /if -->
<!-- if rules.git.manualTestGate -->

- Build, stop, and reply `Ready for manual testing`, with how to test. No commit until the owner has tested and says so.

<!-- /if -->
<!-- if rules.git.conventionalCommits -->

- Conventional commits (`feat:`, `fix:`, `chore:`, `refactor:`, `docs:`), in English, matching the repo's history.

<!-- /if -->
<!-- if rules.git.noAiAttribution -->

- No AI attribution anywhere: no co-author trailers, no "generated with" lines in commits, PR titles or PR bodies.

<!-- /if -->

- Never force-push or rewrite shared history without an explicit ask. Only touch pull requests the owner authored.
- The workspace folder is not a git repo; never run `git init` there. Each child repo is its own repo.
