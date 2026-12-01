---
name: agency-accessibility
description: Audit a screen or component for accessibility on mobile and web against WCAG 2.1 AA. Any stack. Reports findings by severity with the fix for each.
---

# Accessibility

## When to use

Before shipping UI, when a change adds or alters a screen, form, control or media, or when asked to check or improve accessibility.

## Steps

1. Read the target's code and the repo's own design tokens and component library. Reuse its accessible components before proposing new ones.
2. Check each group and note pass, fail or not applicable:
   - **Names and roles:** every interactive element has an accessible name, role and state (selected, disabled, expanded, checked). Icon-only controls are labeled. Mobile: the platform's accessibility label, role and state props. Web: semantic elements first, ARIA only to fill gaps.
   - **Touch and pointer targets:** at least 44 x 44 pt on mobile (48 dp on Android) and 24 x 24 CSS px on web, with spacing between neighbors.
   - **Contrast:** text 4.5:1 (3:1 for large text), icons and control borders 3:1, in light and dark themes and in disabled and error states.
   - **Color alone:** no state, error or status shown by color only.
   - **Text scaling:** layouts hold at 200 percent font scale with no clipped or overlapping text; no fixed heights on text containers. Web: reflow at 320 px width.
   - **Focus and order:** logical reading and focus order, a visible focus indicator, no keyboard trap, focus moves into opened sheets and dialogs and returns on close.
   - **Forms:** visible labels, errors announced and tied to their field, correct input types and autofill hints.
   - **Media and motion:** text alternatives for informative images, captions where audio matters, reduced motion honored, nothing flashing more than three times a second.
   - **Announcements:** loading, success and error changes are announced to screen readers.
3. Where possible confirm on the running app with a screen reader (TalkBack, VoiceOver, or a browser accessibility tree) through a checker role; list what needs a real device.
4. Report findings ranked: blocker (fails AA and stops a task), should fix, nice to have. Each names the element, the criterion and the fix.

## Rules

- Read-only unless the brief asks for the fixes. Fixes go to a builder with the findings as the brief.
- Cite the WCAG 2.1 success criterion number for each failure.
