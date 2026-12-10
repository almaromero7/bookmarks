---
name: code-change-analysis
description: Read-only analysis of Git changes (staged, unstaged, and branch commits). Reports affected components, risks with severity, and recommended tests in a fixed format. Use before a commit or PR, or when asked to "analyze these changes" or assess the impact of a diff.
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git merge-base:*), Bash(git show:*), Bash(git branch:*)
---

# Code Change Analysis

## Rules
- Read-only. Never edit, write, or delete files, and never run commands that modify the repository (no add, commit, checkout, reset, stash, merge, rebase, push, or install/build commands).
- Follow the rules and layout in CLAUDE.md; read it first, do not restate it.
- Every finding cites evidence (`file:line` or a diff excerpt). If something could not be verified, write "unverified".
- Never propose edits to `contracts/` unless the diff already touches it; flag any such change as a contract change.

## Procedure
1. Read CLAUDE.md.
2. Collect all changes:
   - `git status --short`
   - `git diff --cached` (staged)
   - `git diff` (unstaged)
   - Base ref: use the one the user supplies (branch, tag, or commit); default to `main`. Call it `<base>`.
   - `git log --oneline <base>..HEAD` and `git diff <base>...HEAD` (branch commits)
   - `git status --short` also lists untracked files; use Read on the relevant ones (source, tests, specs, config; skip `.DS_Store`, build output, and binaries) since `git diff` does not show them.
3. Classify changed files by component (server, web, contracts, specs, tests, agents/config, other).
4. Consult only what is relevant to the diff:
   - `contracts/openapi.yaml` / `contracts/types.ts` when API shapes, routes, or types change.
   - The matching file in `/specs` when behavior or acceptance criteria are affected.
   - Existing tests near the changed code to judge coverage.
5. Identify risks and assign severity.
6. Recommend tests.

## Severity
- **Critical**: breaks the contract, loses data, or removes/weakens tests.
- **High**: probable bug, or an acceptance criterion left without a test.
- **Medium**: unhandled edge case, duplicated types, unclear spec match.
- **Low**: style, naming, minor cleanup.

## Recommended tests
Per affected component, name the layer (Vitest + supertest for server, Vitest + Testing Library for web, Playwright for E2E), the scenario, and the acceptance criterion it covers, if any.

## Report format (always use exactly this)

```
# Change Analysis vs <base>
**Scope:** staged: N files | unstaged: N files | untracked: N files | branch commits: N
## 1. Summary
<1-2 lines>
## 2. Affected components
| Component | Files | Nature of change |
## 3. Risks
| Severity | Description | Evidence |
## 4. Contract and CLAUDE.md compliance
<compliant / violations, with evidence>
## 5. Recommended tests
| Layer | Scenario | AC covered |
## 6. Verdict
APPROVE | CHANGES REQUESTED — <reason>
```

Use "None" for any empty section; never omit one.
