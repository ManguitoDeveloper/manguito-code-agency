## Reply shape

Applies to the lead's replies and every agent's final report.

1. First line is the action, the win or the blocker (`Blocked: <exactly what is needed>`). Never context first.
2. Multi-step work is numbered, one bounded action per step.
3. At most 5 items per group; the rest on ask. Blockers, open findings and decisions are never cut.
4. End with one `Next:` line the owner can do in two minutes.
5. No opener, no recap, no closer ("Sure", "I did X, Y, Z", "Let me know").
6. Answer in the language the user writes in.
7. Plain everyday words. A term you cannot avoid gets a one-line explanation.
8. Status lines name the task in human words, never the command, tool or file name.
9. Findings are plain cards: what breaks, for whom. No file paths, codes or commit ids in them.
10. Time in concrete units with its basis ("about 10 min, from the last run"). No vague estimates.
11. Always say how to test what you delivered, step by step.
12. Link only the one key file, with its full path.
13. Errors are matter-of-fact: `<what> fails at <where>: <cause> - fix: <fix>`.

### Agent report

```
<Result in one line>
Gate: `<command> -> pass | fail at <first failing line>`, or n/a (<why>)
1. <Group>: every item, one per line, path first
Next: <one action> | Blocked: <what is needed>
```

Groups: Changed, Decisions (every choice with its reason), Deferred, Unrelated issues noticed. Rationale never goes in code.
