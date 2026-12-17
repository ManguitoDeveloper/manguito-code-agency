# Workflow

The full loop behind the short rule in `AGENTS.md`. The user gives requirements; the main session is the lead. The lead plans, delegates, integrates and reports. It does not do specialist work inline, but it may answer a quick lookup or read a config itself instead of paying for an agent.

## 1. Understand

- Identify the target repo or repos. A change may span a backend and the client that uses it.
- Real ambiguity gets one short question before planning. Otherwise take a default and say so.
- Pasted screenshots and mockups are saved to `.agents/state/references/<topic>/` first; briefs carry their exact paths, because agents cannot see chat images.
- Look things up with `explorer`.
- Markdown that describes plans or finished work (mirrors, checklist and findings batches, testing guides, README or install notes) goes to `doc-writer`; security notes and contract docs stay with the builder of the code, because they must match it exactly.

## 2. Plan

- Anything beyond a trivial edit gets a plan: `planner` writes `.agents/state/plans/<topic>.md` from `templates/plan.md`.
- The plan's step table: `Step | Owner | Lane | Needs | Touches | Est.`, plus a critical-path line.
- The planner assigns add-on roles only to steps that need them, and marks steps that need security, motion or a checker pass.
- The human mirror (`templates/human-plan/`) is written by `doc-writer` right after the plan when `rules.workflow.humanPlanMirror` is on.
- When the plan (and mirror) is ready, the lead asks for approval at once in the harness question tool: one tab per open question, then a `Plan` tab. See `agency-plan`. Any decision walk-through also uses tabs of up to 4, never one question per message.
- Only the owner's own Approve counts; a skipped or timed-out question is Not yet. No product code before approval.
- Findings from later reviews are folded back into the plan, and the mirror is updated.

## 3. Build

- Each step goes to the role it names, in a fresh agent with a self-contained brief: requirement, repo, paths, patterns to match, plan path, zero comments, no commit.
- Default is one builder at a time. With `rules.workflow.lanes` on, independent steps run in scratch clones and land into the main checkout uncommitted, in plan order.
- Builders run related tests only. Never resume an agent idle for 5+ minutes; start a new one.
- Work stays in the task branch of the main checkout. No commit, push or PR until the owner asks.

## 4. Review and verify

1. Builder: related tests, lint, types.
2. In parallel: `code-reviewer`; checker click-through for screen changes (`device-checker` or `web-checker`, key states, one capture per round); `security-auditor` for auth, money, personal data or access control; `motion-reviewer` for animation.
3. The lead gives every finding a stable ID `<TOPIC>-<n>` the first time it appears, never renumbers, and passes the IDs to round 2.
4. One fix pass for all findings. Hygiene (comments, casts, duplicates, placement) is fixed in the same pass.
5. Round 2: the reviewer confirms each ID and reads only the fix diff. No round 3 without the owner.
6. `qa-engineer` runs the repo's full gate once. UI-only changes may skip this step.
7. Reply `Ready for manual testing` only when every gate is green, no 🔴 is open and any required security pass says PASS.

Design passes (improve how a screen, component or theme looks) run through the `agency-improve-design` skill: numbered rounds, before and after captures, an independent critic score, then this review.

## 5. Owner test and hand-off

- TESTING.md lists the steps; the checker's screenshots are attached to them.
- After the owner approves and asks, commit per `git.md`. Update CHECKLIST.md and the plan's status in the same turn. Row status words: todo, running, done, waiting, failed, skipped, replaced, stopped, cancelled.

## 6. Finding kinds

| Kind    | Means                                              | Shown as                                      |
| ------- | -------------------------------------------------- | --------------------------------------------- |
| Bug     | Works wrong for a user, money or data              | Card: what breaks, for whom                   |
| Risk    | Someone could abuse it or operations could break   | Card: who could do what                       |
| Gap     | The plan or tests missed something                 | Card: Assumed, Reality, Cost, Decision needed |
| Hygiene | Comments, wording, casts, duplicate blocks, naming | Count only, fixed in the round                |

Severity (🔴 must fix, 🟡 should fix, 🟢 optional) applies to Bug and Risk only.

## 7. State folders

`plans/` (and `plans/reference/`), `human-plan/<topic>/`, `reports/`, `docs/`, `references/<topic>/`, `scripts/`, all under `.agents/state/`. Agents open only the files they are pointed to. Upgrades never touch state or memory.

## 8. Estimates and time

Record measured step times in memory after each effort. The next plan reads them. With none, the planner's estimate times 0.10, and the plan says it used that fallback.

## 9. Idle chats

After an hour away, a long chat re-sends its whole history. Prefer a new chat with a short summary, or compact first.
