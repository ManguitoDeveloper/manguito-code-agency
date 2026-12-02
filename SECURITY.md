# Security

## Reporting a vulnerability

Report it privately through GitHub: open the repository's Security tab and choose "Report a vulnerability". Please do not open a public issue for it.

## Supported versions

Only the 0.1.x line is supported.

## Known limitations in 0.1.0

- The guard is a safety net against agent mistakes, not a sandbox. An agent that runs an interpreter (`python -c`, `node -e`) or a git alias can still write protected files or push.
- Only install the kit into folders you trust. Settings, links and copies that ship inside a downloaded bundle or a cloned repo can still influence what the kit installs in some cases (tool-server entries under a catalog name, a catalog skill pointed at another repo, overlay rules and roles, links inside `.agents/`). Review the plan output before confirming. Planned for 0.1.1.
- The shared engine at the default path is adopted as is; do not unpack archives into it. Rollback asks before switching and refuses versions this engine never installed.
- A copied agent file that keeps the kit's generated marker is treated as kit-made.
