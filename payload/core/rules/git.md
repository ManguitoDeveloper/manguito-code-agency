## Git

<!-- if rules.git.branchPerTask -->

- One task is one branch, named for the task (`feat/<topic>`). Work in the main checkout; never create worktrees. Repos in `rules.git.directBranchRepos` may commit to their current branch.

<!-- /if -->
<!-- if rules.git.commitOnlyWhenAsked -->

- Commit, push and open pull requests only when the owner asks: `/agency-checkpoint` ("checkpoint") for a local commit; `/agency-draft` ("make a draft") or `/agency-ship` ("ship it") for commit, push and pull request. Never bundle them into another request or start them on your own.

<!-- /if -->
<!-- if rules.git.manualTestGate -->

- Build, stop, and reply `Ready for manual testing`, with how to test. Before the owner tests, only `/agency-checkpoint` or `/agency-draft`. `/agency-ship` or "ship it" says the test passed.

<!-- /if -->
<!-- if rules.git.conventionalCommits -->

- Conventional commits (`feat:`, `fix:`, `chore:`, `refactor:`, `docs:`), in English, matching the repo's history.

<!-- /if -->
<!-- if gates.commitMessage.enabled -->

- Commit messages follow the repo's commitlint config, else `.agents/core/templates/commitlint.json`. Write the message to a file and run `node .agents/core/bin/agency.mjs git check <repo> --for commit --message-file <file>` before `git commit -F <file>`.

<!-- /if -->
<!-- if rules.git.noAiAttribution -->

- No AI attribution anywhere: no AI co-author trailers, no "generated with" lines in commits, PR titles or PR bodies.

<!-- /if -->

- Never force-push or rewrite shared history without an explicit ask. Never skip a repo's hooks (`--no-verify`). Only touch pull requests the owner authored.
- The workspace folder is not a git repo; never run `git init` there. Each child repo is its own repo.
