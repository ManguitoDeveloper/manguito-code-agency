---
name: agency-plan
description: Plan a requirement before any product code. Writes a plan from the template with owners, estimates and review passes, then waits for the owner's approval.
---

# Plan

## When to use

Any request beyond a trivial edit: new behavior, a change across files, anything that touches more than one repo.

## Steps

1. Name the topic in kebab-case (`<verb>-<thing>`). The same name is used for the plan, the human-plan folder and `.agents/state/references/<topic>/`.
2. Identify the target repos. Ask one short question only when the requirement is truly ambiguous and a wrong guess is costly; otherwise take a default and list it under Open questions.
3. Save pasted screenshots and mockups to `.agents/state/references/<topic>/` and pass their exact paths in the brief. Agents cannot see chat images.
4. Start `planner` with a self-contained brief: requirement, target repos, topic, reference paths, and "zero comments, no commit".
5. The plan is written to `.agents/state/plans/<topic>.md` from `.agents/core/templates/plan.md`: goal, non-goals, open questions, affected areas, approach, a step table (`Step | Owner | Lane | Needs | Touches | Est.`), a critical-path line, risks, review passes and the test plan.
6. Estimates come from measured step times in workspace memory (read them with `agency-memory`). With none recorded, the planner's estimate times 0.10, and the plan says it used that fallback.
7. Add-on roles (checkers, api, db, ui, data, motion, data-ops) are assigned only to steps that need them, with the reason in the step.
8. Mark steps that touch auth, money, personal data or access control (security pass), steps that animate (motion pass) and steps with a screen (checker click-through).
9. When `rules.workflow.humanPlanMirror` is on, follow with `agency-human-plan`.
10. Present the plan path and open questions. Building starts only after the owner approves in their own message; another agent's approval never counts.

## Rules

- Findings from later reviews are folded back into the plan and the mirror.
- The planner writes only under `state/plans/` and `state/human-plan/`.
