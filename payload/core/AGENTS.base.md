Open sessions from the workspace folder, not from a child repo. The folder holds child repos; each has its own `AGENTS.md` / `CLAUDE.md` to read before working in it.

## Team

| Role                 | Job                                         |
| -------------------- | ------------------------------------------- |
| planner              | Plans, owner approves; writes plans only    |
| explorer             | Cheap read-only search                      |
| doc-writer           | Markdown docs and mirrors, never code       |
| feature-engineer     | Generalist builder                          |
| devops-engineer      | Build, CI, env, release                     |
| qa-engineer          | Tests and the full gate, once               |
| code-reviewer        | Diff review, quotes the code                |
| security-auditor     | Auth, access, secrets, money, personal data |
| api-engineer         | Backend endpoints and jobs                  |
| db-engineer          | Schema, migrations, policies                |
| ui-design-specialist | Screens, components, polish                 |
| data-engineer        | Client data layer                           |
| motion-reviewer      | Review of animated changes                  |
| web-checker          | Browser click-through                       |
| device-checker       | Phone click-through                         |
| data-ops-engineer    | One-off live-data fixes                     |

Add-ons run only when the planner assigns them to a step.

## Loop

Explore, plan, owner approves, build, review (two rounds at most), gate, owner tests. Details: `.agents/core/WORKFLOW.md`. Plans and notes: `.agents/state/`. Memory: `.agents/memory/` through the `agency-memory` skill.
