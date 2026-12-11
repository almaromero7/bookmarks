# Module 03 — Subagents: case study

## Goal
Find a controlled defect with a read-only subagent, then have a second subagent
turn the finding into a regression test. The main session only orchestrates:
it does not do the analysis or write the test itself.

## Roles and tools
| Role | Responsibility | Tools |
|---|---|---|
| Main session | Delegates, relays results, asks the user to decide on conflicts | All |
| `code-reviewer` | Read-only analysis of the diff against `HEAD` | Read, Grep, Glob, Bash |
| `test-engineer` | Turns findings into regression tests; never delegates | Read, Write, Edit, Bash, Grep, Glob |

## Constraints
- `code-reviewer` is read-only. It never creates, edits or deletes files.
- `test-engineer` normally writes only under `tests/e2e`, `/tasks` and `tasks/blocked.md`.
  Web unit tests belong to `frontend-dev`. For this exercise the user approved a
  one-off exception to write in `web/src/search.test.ts`.
- No app-code edits, no changes to existing tests, no commits, no other agents.

## Isolated context and reused Skill
Each subagent starts with a fresh context: it sees only its config and the
prompt the main session writes. Only its final report comes back.
`code-reviewer` preloads the `code-change-analysis` Skill through its `skills:`
frontmatter, so every review uses the same method and table format.

## Controlled defect
One line changed in `matchesSearch` (`web/src/search.ts:20`):
`foldAscii(bookmark.url)` → `foldAscii(bookmark.url.split("#")[0])`.
This drops the URL fragment before matching, which contradicts spec D21
("full stored URL exactly as stored").

## Real findings (code-reviewer)
| ID | Type | Severity | Evidence |
|---|---|---|---|
| F1 | defect | should-fix | `https://example.com/docs#install` + query `install` → expected match (D21), actual no match |
| F2 | risk | should-fix | Possible client/server mismatch; the server search was not checked |

Only F1 was handed over.

## Finding handover and severity normalization
`test-engineer` expects a path to a findings file. The main session created
`reports/review-findings.md` containing only the F1 row, copied unchanged.
No severity normalization was needed: `test-engineer` only skips nits, so
`should-fix` was kept as is.

## Generated test
```ts
it("F1 / D21: matches query against the URL fragment (full stored URL, including `#`)", () => {
  const doc = bm("Docs", "https://example.com/docs#install");
  expect(matchesSearch(doc, "install")).toBe(true);
  expect(matchesSearch(doc, "#install")).toBe(true);
  expect(matchesSearch(doc, "docs#")).toBe(true);
});
```

## RED
`test-engineer` added the test but could not run it: `vitest: command not found`,
because dependencies were not installed. With the user's approval, the main
session then ran `npm install --ignore-scripts`. A plain `npm install` had failed
building `better-sqlite3` on Node v26. It then ran `npm run test:web`:
`Tests 1 failed | 177 passed (178)`. F1 failed at `search.test.ts:96`,
`expected false to be true`, which confirms the defect.

## GREEN
After restoring `web/src/search.ts` to `HEAD`, the result reported for
`npm run test:web` was **178 passed, 0 failed, 7.10 s**. This run's output
was not captured in the session transcript.
`web/src/search.test.ts` is kept, so the regression test now guards D21.

## Sequence
```mermaid
sequenceDiagram
  actor U as User
  participant M as Main session
  participant CR as code-reviewer
  participant TE as test-engineer
  U->>M: Analyze changes vs HEAD
  M->>CR: Delegate (read-only)
  CR-->>M: Findings F1, F2
  U->>M: Hand over F1 only
  M->>M: Write reports/review-findings.md
  M->>TE: Findings path + approved exception
  TE-->>M: Test added, not run (no vitest)
  M->>M: npm install --ignore-scripts, npm run test:web
  M-->>U: RED: 1 failed / 177 passed
  Note over U,M: search.ts restored to HEAD
  Note over U,M: GREEN reported: 178 passed
```

## Limitations
- Server tests (`npm run test:server`) and E2E (`npm run test:e2e`) were not run.
- `better-sqlite3` was not compiled, so the server cannot run in this setup.
- Finding F2 (client/server parity) was not investigated.
- Agent instructions and tool lists are not a security sandbox. They guide
  behavior, but they do not isolate the filesystem or enforce permissions.
