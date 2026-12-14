# Module 04 — Hooks: automatic TypeScript validation

## Objective
Have Claude Code type-check the frontend automatically after every edit, with no
manual step, and send any errors straight back to Claude.

## Claude Code execution lifecycle
Claude picks a tool → `PreToolUse` hooks → the tool runs → `PostToolUse` hooks →
the hook's result goes back into Claude's context. This module uses only `PostToolUse`.

## PostToolUse event and Edit/Write matcher
`PostToolUse` fires after a tool call succeeds. The matcher `Edit|Write` limits the
hook to file edits and file writes, so Bash, Read and other tools don't trigger it.

## Hooks configuration in settings.json
`.claude/settings.json`:
```json
{ "hooks": { "PostToolUse": [ { "matcher": "Edit|Write", "hooks": [ {
  "type": "command",
  "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"",
  "timeout": 120 } ] } ] } }
```
The hook runs through `node` with an absolute path built from `$CLAUDE_PROJECT_DIR`,
so it doesn't depend on the current directory, the shell or the executable bit.

## Validation script responsibilities
`.claude/hooks/validate-code.mjs`:
- reads the hook event, decides whether the edited file is in scope, and runs
  `npm exec -w web -- tsc --noEmit`;
- **reports** errors and never fixes them;
- tells TypeScript diagnostics (`error TS####`) apart from infrastructure failures.

## JSON input through stdin
Claude Code sends the event as JSON on stdin. The script reads it in full, parses it,
and takes `tool_input.file_path`. If the JSON can't be parsed, the script exits 1.
If `file_path` is missing, it exits 0.

## File scope and execution constraints
- Only files whose path relative to the project starts with `web/src/` and ends in
  `.ts` or `.tsx` are checked. Paths outside the project (`../`) are ignored.
- The project directory comes from `CLAUDE_PROJECT_DIR`, then the event's `cwd`,
  then `process.cwd()`.
- `tsc` gets a 90 s timeout, which stays under the 120 s hook timeout.
- The whole `web` workspace is type-checked, not just the edited file.

## Exit codes 0, 1 and 2
| Code | Meaning | Effect |
|------|---------|--------|
| 0 | Check passed, or file out of scope | Silent to Claude; stdout appears only in the transcript |
| 1 | Infrastructure error (bad stdin, npm/tsc failed to run, timeout, signal) | Non-blocking; shown to the user, not to Claude |
| 2 | TypeScript errors found | Blocking feedback: stderr goes back to Claude |

## Windows and macOS compatibility design
- Written in Node (`.mjs`) rather than a shell script, so there are no bash/PowerShell differences.
- `spawnSync` uses `shell: isWindows`, because on Windows `npm` is `npm.cmd` and needs a shell.
- `windowsHide: true` stops a console window from appearing.
- Paths are normalized to `/` and, on Windows, compared case-insensitively.

## Exercise flow
```mermaid
flowchart TD
  A[Claude calls Edit on web/src/search.ts] --> B[Edit writes the file]
  B --> C{PostToolUse matcher Edit or Write}
  C --> D[validate-code.mjs reads JSON from stdin]
  D --> E{web/src .ts or .tsx?}
  E -- no --> F[exit 0, nothing reported]
  E -- yes --> G[npm exec -w web -- tsc --noEmit]
  G --> H{Result}
  H -- pass --> I[exit 0, no message to Claude]
  H -- TS errors --> J[exit 2, errors on stderr]
  H -- npm/tsc failure --> K[exit 1, infrastructure error]
  J --> L[Claude receives the blocking error]
  L --> M[Edit stays applied, not reverted]
```

## Results

### Initial TypeScript validation
Before the exercise, a TypeScript validation finished with **exit code 0**.

### Controlled TypeScript error introduced
Using the Edit tool only, line 20 of `web/src/search.ts` was changed from
`const url = foldAscii(bookmark.url);` to `const url: number = foldAscii(bookmark.url);`.
TypeScript was not run by hand.

### Actual automatic Hook execution
The hook ran on its own right after the Edit and returned:
```
[validate-code] TypeScript check FAILED after editing .../web/src/search.ts.
Command: npm exec -w web -- tsc --noEmit

src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
```

### Detected errors TS2322 and TS2339
- **TS2322** (line 20): `foldAscii` returns a `string`, which can't be assigned to `number`.
- **TS2339** (line 25): `url.includes(...)` is invalid on a `number`. One wrong
  annotation caused a second error further down.

### Application code restoration
The original line was put back with the Edit tool. The hook ran again and **reported
no error**. A successful check gives no explicit message to Claude, because exit 0
output isn't added to its context. The final state was therefore confirmed by a
separate TypeScript validation, which finished with **exit code 0**. No application
code changes remain.

No unit, integration or E2E tests were run in this exercise. Only TypeScript type checking was done.

## Lessons learned and limitations
- **PostToolUse detects and reports errors. It doesn't prevent or revert an edit**,
  because the file is already written when the hook runs. Blocking an edit would need `PreToolUse`.
- When a check succeeds, Claude gets no message, so "no hook output" isn't proof of a
  pass. Confirm with an independent run.
- Exit code 2 is the only code that puts the errors in front of Claude. Exit code 1
  keeps infrastructure failures from looking like code errors.
- Type-checking the whole workspace catches errors that spread to other lines
  (TS2339), but it's slower on large projects.
- The scope is limited to `web/src`. Edits in `/server` aren't validated by this hook.
