---
name: agency-see-ya
description: End-of-day save. Stops running work, updates the topic's progress files, writes a short resume brief to state/see-ya/ so agency-good-morning can restart the work in a fresh chat.
---

# See ya

## When to use

The owner says "see ya", "pause for today" or "write a resume brief", or asks to continue the work later in a new chat. The owner's short name for the chat, if any, is the slug.

## Steps

1. Run `node .agents/core/bin/agency.mjs see-ya list` to see what is already on the pile.
2. Stop every running subagent, background shell, monitor and workflow of this chat with the harness's stop tool: Claude Code `TaskStop` with the task id, Antigravity `manage_task`. Nothing keeps working after the reply. For each one, note what it left: files changed, uncommitted state, whether its output is usable.
3. For every effort this chat worked on that has `.agents/state/human-plan/<topic>/`, bring it up to date:
   - `CHECKLIST.md`: tick what is done with its proof, mark running steps `stopped (<what it left>)`, keep the step numbers.
   - `RESUME.md` in that topic: the detailed state (what is uncommitted, in which files, what to verify first).
   - `FINDINGS.md` and `next-paths.md`: add what was raised today and not yet recorded.
   - The plan: fold in the decisions the owner made today.
   - Memory: when a lasting rule or fact came up, record it with `agency-memory`.
     With no topic folder, skip this step; the brief carries everything.
4. Write the brief to `.agents/state/see-ya/<YYYY-MM-DD-HHMM>-<slug>.md` (never into its `handoff/` or `taken/` folders). The slug is the kebab-case name of the work. When the pile already holds an entry with the same slug, overwrite that file instead of adding a second one.
5. Reply with the result shape below.

## Brief format

Write the brief from `.agents/core/templates/see-ya/brief.md`: the five frontmatter keys and the six sections, one to two pages, plain words, written for a new chat that knows nothing.

## Reply

```
Saved to the pile: <title> (<n> chats on the pile)
1. Stopped: <agents and jobs, or "nothing was running">
2. Updated: <progress files touched>
3. Brief: <path>
Next: open a new chat in <workspace> and say good morning (agency-good-morning)
```

## Rules

- Write only under `.agents/state/` (the brief, and the topic files named above) and, through `agency-memory`, the memory store.
- The brief points to files; it never copies what they hold.
- Never put secrets, tokens, passwords or personal data in the brief.
- Take nothing from the pile: that is `agency-good-morning`.
