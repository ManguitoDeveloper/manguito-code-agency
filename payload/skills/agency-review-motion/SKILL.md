---
name: agency-review-motion
description: Review animation in a change through motion-reviewer. Uses the review-animations and animation-performance skills when installed, otherwise the built-in checklist.
---

# Review motion

## When to use

A diff animates anything: transitions, gestures, entering or exiting elements, animated styles, route animation options, loaders. Runs in the review round next to `code-reviewer`; findings share the round's IDs.

## Steps

1. Check `.agents/skills/` for the third-party skills `review-animations` and `animation-performance`. The workspace installs them for matching UI stacks; `mca skills list` shows what is installed.
2. Start `motion-reviewer` with a self-contained brief: the diff location, the plan path, the IDs to use, and which of the two skills are installed. It reads only your brief and its role.
3. With the skills installed, the reviewer applies them to every animated element in the diff. Without them, it uses the checklist in its role: purpose, timing, curves, interruption, reduced motion, cost, route transitions, cleanup.
4. Findings come back as `APPROVE` or `CHANGES REQUESTED` with severity, the quoted code and the fix. The lead merges them into the round's FINDINGS.md.
5. Builders fix motion findings in the same single fix pass as the other findings. Round 2 confirms by ID.
6. Motion that needs to be felt (spring settle, gesture feel) goes to the owner's test steps; a checker can capture frames but cannot judge feel.

## Rules

- The reviewer is read-only.
- A change that animates and skips this pass is not ready.
