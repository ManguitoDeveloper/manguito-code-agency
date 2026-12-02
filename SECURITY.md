# Security

## Reporting a vulnerability

Report it privately through GitHub: open the repository's Security tab and choose "Report a vulnerability". Please do not open a public issue for it.

## Supported versions

Only the 0.1.x line is supported.

## Known limitations in 0.1.1

What the kit is for: it keeps an agent from making mistakes inside a workspace and stops a folder you did not write from changing what the kit runs. It does not defend against someone who already controls your machine.

- The guard is a safety net, not a sandbox. An agent that runs an interpreter (`python -c`, `node -e`), a git alias, or a persistent `git config remote.<name>.push` can still write protected files or push.
- Threat-model boundary: anyone who can already write into an installed workspace or into an existing engine is out of scope. They could add raw hooks to the harness settings directly, without the kit.
- Hooks run the engine's current code and do not hash it again on every call. `mca doctor` detects drift afterwards.
- In copy mode, a changed `.agents/core` is caught by `mca doctor`, not by the hook. The hook only checks that the copy still matches the one the lock records.
- `.claude/settings.json` and `.agents/hooks.json` are not sealed inputs. A change there is not reported as an input change; the kit rewrites its own entries on the next `init`, `upgrade` or `sync`.
- The scan for repositories that set `core.worktree` into `.agents` or `.claude` is bounded. It skips `node_modules` and does not read very large trees. When a repository is missed, the hooks notice the consequence at run time and fall back to guard-only.
- An engine planted before the first install that holds only real release copies keeps its `lock.key`. Install into a fresh engine folder when you do not know who wrote the existing one.
- Windows: `lock.key` is protected only by the permissions of your user profile folder, so keep the engine inside it. A Documents folder moved into OneDrive can break the engine (`mca doctor` warns). The PowerShell guard covers a subset of commands and asks when it cannot read one. Antigravity on Windows is unverified.
- Claude hooks in exec form need Claude Code 2.1.139 or newer. `mca doctor` warns on an older one.
- Commands the guards do not follow: `robocopy` and `xcopy` (which can purge or overwrite a folder), `xargs rm`, `find -delete`, `curl -o`, `cmd //c` from Git Bash, `unzip -d`, `cp -t`, `mv -t`, `dd of=`, and a recursive delete that names the workspace through a wildcard such as `rm -rf ws/?*` from Bash.
- A gate that throws fails open: the call goes ahead as if the guard had passed. Only the "too long or too complex" case asks.
- Windows: Claude Code may start a `node.exe` planted in the project folder to run the hooks (MCA-125). Not verified on Windows; keep untrusted folders out of the workspace.
