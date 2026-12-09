---
name: agency-doctor
description: Check the kit install in this workspace. Reports engine, links, always-on size, connectors and drift, then fixes what is safe with the owner's OK.
---

# Doctor

## When to use

Something looks wrong (a missing agent or skill, a hook that does not fire, a stale file), after a move or upgrade, or when asked "is the kit healthy".

## Steps

1. Run `mca doctor` from the workspace folder, or `node .agents/core/bin/agency.mjs doctor` when `mca` is not on the path.
2. Read the result by group: engine path and version, engine files edited by hand, broken links, workspace engine version behind `current`, missing `@AGENTS.md` import in `CLAUDE.md`, `AGENTS.md` over the byte budget, workspace folder turned into a git work tree, connectors enabled outside the workspace, and the checks `antigravity-models`, `antigravity-role-names`, `antigravity-tools`. `default-skills` is printed only by `mca doctor`, not by the in-workspace doctor.
3. Report each problem as `<what> at <where>: <cause> - fix: <fix>`.
4. Safe fixes the owner approves: `mca upgrade` for a version gap, `mca update` for a missing default skill, a corrected `tiers.antigravity` value in `kit.json` for a bad model, a renamed overlay role for a reserved Antigravity name, `node .agents/core/bin/agency.mjs sync` for a stale generated file, `mca init --copy` for links that are not followed, `mca connectors off <name>` for a connector. Run them and run doctor again.
5. Report only what doctor itself reports for account-level or user-level settings; never change them.

## Rules

- Never edit files under the engine folder by hand.
- A generated file the owner edited is kept; the new version lands under `.agents/.upgrade/`.
