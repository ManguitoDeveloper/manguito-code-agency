# Security

## Reporting a vulnerability

Report it privately through GitHub: open the repository's Security tab and choose "Report a vulnerability". Please do not open a public issue for it.

## Supported versions

Only the 0.1.x line is supported.

## Known limitations in 0.1.2

What the kit is for: it keeps an agent from making mistakes inside a workspace and stops a folder you did not write from changing what the kit runs. It does not defend against someone who already controls your machine.

- The guard is a safety net, not a sandbox. An agent that runs an interpreter (`python -c`, `node -e`), a git alias, or a persistent `git config remote.<name>.push` can still write protected files or push.
- The guard does not look inside command substitutions, backticks, `eval`, or text piped into a shell (`echo $(rm -rf ~)` and `echo 'x' | bash` pass).
- A heredoc body written to a file by `cat`/`tee` is not read; it runs unchecked when that file runs (a script, a git hook, a shell profile), as with `printf ... > file`. Commit and `gh` message heredocs (`git commit -m "$(cat <<'W' ... W)"`, `gh pr create --body ...`) are not skipped; no message form passes that 0.1.1 caught, and a multi-line message after a skipped sink asks. One that holds a line `W` followed by commands runs them as the shell does. A heredoc that is not a `cat`/`tee` sink and holds an odd quote (`# don't` inside `python3 - <<'PY'`) asks, as do lines after a skipped body that leave a quote open; so does any other shape the guard cannot read to the end. The guard reads every command in the line, nested shells and PowerShell included, and a block anywhere wins over a question earlier in the line (`git reset --hard ; rm -rf ~` is blocked). When the full check cannot finish, a plain re-check (the 0.1.1-style split, with the same prefix and redirect handling) runs on the raw command, up to 32768 characters, and blocks when it blocks. The full check and the re-check share one time budget of about 3 seconds. A separator inside `${...}`, `$(...)`, backticks or `<(...)` is read both ways, inline and split as in 0.1.1, and the stricter verdict wins; an unterminated expansion, or a `;;`, `;&`, `;;&` or `;|` after one, asks unless the 0.1.1 split blocks. A lone `&` or `&>` is also read both ways (command separator or part of the command); the stricter verdict wins. A command over 32768 characters, or over 262144 when bodies are skipped, or still over 32768 after the skipped bodies are removed, asks.
- Accepted extra prompts compared with 0.1.1: a `case ... ;;` clause after any earlier expansion asks, and a `cat`/`tee` sink followed by a multi-line or heredoc commit message asks.
- More accepted prompts (0.1.1 asks too): PowerShell `Remove-Item -Recurse -Force $x, ~` asks on the path the guard cannot resolve before the other paths are checked (also `~ > $x` redirects).
- `cmd /c "rd /s /q %X% & rd /s /q <home>"`: inner `cmd` commands stop at the first ask.
- `git push -f o HEAD main` outside a repository or on a detached HEAD asks (unresolved `HEAD`) before `main` is checked; inside a repository it blocks.
- `rm -rf <path token over 4096 characters> ~` asks (token length limit).
- `bash -c 'a' -c 'b'`: only the first `-c` script is read.
- Shapes 0.1.1 also passes: a `case` clause without `;;` inside `$(...)` hides later arguments (`rm -rf $(case a in a) true; esac) ~`); a trailing redirect on `cd` is tracked as a successful `cd` (`cd /var/empty </nonexist ; rm -rf ../ws`), the same class as a failing `cd`; a top-level `case a in a) rm -rf ~ ;; esac` passes because shell keywords are not read (MCA-154); bash 3.2 can close a commit message heredoc early (`"it's" )`), and message heredocs are judged as in 0.1.1; ANSI-C quoting (`$'\''`); zsh `&!`; option-taking wrappers (`nice`, `timeout`, `xargs`, `stdbuf`).
- Threat-model boundary: anyone who can already write into an installed workspace or into an existing engine is out of scope. They could add raw hooks to the harness settings directly, without the kit.
- `diagram-design` installs by default in every workspace. It is fetched with `git` at a commit pinned in the shipped catalog (an unsealed folder `kit.json` cannot move that pin; a sealed one that pins another commit gets an offer labelled `(pinned by kit.json, not the catalog)` that is asked about even under `--yes`) and shown with its source and license before it is applied; `mca skills remove diagram-design` or `--no-third-party` skips it. Only the shipped catalog can mark a skill as a default, so a folder's `kit.json` cannot make one install everywhere. The report page the `agency-report` skill writes is checked by `agency.mjs report check` for scripts and network references, and `report open` opens a local file only.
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
