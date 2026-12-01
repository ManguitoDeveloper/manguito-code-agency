## Coding standards

Binding in every repo; a repo's own rules add stack specifics.

### Comments

- Zero comments by default. A comment survives only for a non-obvious gotcha, a workaround with its reason, a `TODO(...)`, or a tricky business rule. Never narration, banners, file headers or rationale.
- Rationale belongs in the report or the PR, not the code.

### Types

- No cheap casts: `as any`, double casts, `@ts-ignore`, or a non-null `!` where a guard belongs. Use narrowing and precise types.

### Duplication

- No block of 10+ lines (about 100 tokens) repeated in code or tests. Same assertion over inputs is one table; a mock or fixture used twice is a helper; one setup hook per file or group.

### Structure

- File placement follows the repo's own layout: list the target folder and a sibling first, match them. Never leave a new part loose at a unit's root where the repo uses subfolders.
- Choosing a value from a closed key (mode, status) is a lookup map, not nested ternaries.
- Prefer early returns over if-else ladders.

<!-- if rules.codingStandards.react -->

### React

- A view picked from one closed key with three or more branches is a renderer map (`Record<Key, () => Node>`); other checks are early returns before it.
- A branch ladder becomes a `renderContent` closure with one early return per branch.

<!-- /if -->

### Before handing back

Run the workspace comment gate and clear what it lists; scan the diff for repeated blocks.
