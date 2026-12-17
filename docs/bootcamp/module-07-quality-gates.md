# Module 07 — Automated Validation & Quality Gates

## Objective
Module 06 made CI run on every pull request. Module 07 makes the result **binding and
readable**:

- Every validation step reports its own outcome, and the job reports the combined outcome.
- Vitest results are written as **JUnit XML** and Playwright results as **HTML + JSON**. Both
  are uploaded as **artifacts** with a fixed retention period.
- Each job writes an **Execution Summary** to the run page through `GITHUB_STEP_SUMMARY`.
- `main` has **branch protection** that requires the `checks` and `e2e` status checks to pass
  before a pull request can be merged. That makes them **quality gates**.
- The gate was tested on purpose with a **controlled fault injection** and then recovered with
  `git revert`.

The workflow is `.github/workflows/ci.yml`. Every YAML snippet below is copied from it. This
module didn't change application code, tests or contracts.

## Automated validation fundamentals
Automated validation means the same checks run on every change, on a clean machine, with no
human judgment needed to read the result. A good automated check has four properties:

| Property | How `ci.yml` provides it |
|---|---|
| Repeatable | `npm ci` installs exactly what `package-lock.json` says, on a fresh `ubuntu-latest` runner |
| Objective | Each command's exit code decides the outcome; zero passes, non-zero fails |
| Complete | Independent checks keep running after one fails, so one run reports every broken check |
| Traceable | JUnit/JSON reports, artifacts and a step summary record what ran and what it found |

The validation layers in this project:

| Layer | Command | Tool | Job |
|---|---|---|---|
| Backend static analysis | `npx --no -- tsc -p server/tsconfig.json` | TypeScript | `checks` |
| Frontend static analysis + build | `npm run build -w web` (`tsc && vite build`) | TypeScript, Vite | `checks` |
| Backend unit/integration | `npm run test:server` | Vitest | `checks` |
| Frontend unit/component | `npm run test:web` | Vitest | `checks` |
| End-to-end | `npm run test:e2e` | Playwright (Chromium) | `e2e` |

## Quality gates: definition and purpose
A **quality gate** is a condition that a change must meet before it can move to the next
stage. Here the stage is "merged into `main`" and the condition is "the required status checks
`checks` and `e2e` succeeded on the latest commit of the PR".

A CI workflow alone is **not** a gate. It only reports. Without branch protection, a red check
is a warning that anyone can ignore by clicking **Merge**. The gate exists only when the
repository enforces the check.

```mermaid
flowchart LR
  DEV[Developer pushes<br/>to PR branch] --> CI[CI workflow<br/>checks → e2e]
  CI --> ST[Status checks<br/>reported on the PR]
  ST --> BP{Branch protection on main<br/>checks AND e2e = success?<br/>branch up to date?}
  BP -- yes --> MERGE[Merge button enabled]
  BP -- no --> BLOCK[Merging is blocked]
  BLOCK --> FIX[Fix or revert<br/>push again] --> CI
```

| Without a gate | With a gate |
|---|---|
| CI result is advisory | CI result decides whether merge is possible |
| A broken change can reach `main` by mistake | A broken change can't be merged through the UI or API |
| Review must catch everything | Review focuses on design; the machine catches regressions |

## Execution statuses
GitHub uses the same four outcomes for steps, and similar ones for jobs:

| Status | Icon in the summary | Meaning | Typical cause in this workflow |
|---|---|---|---|
| `success` | ✅ | Ran and exited with code 0 | All tests passed |
| `failure` | ❌ | Ran and exited non-zero | A failed test, type error or `exit 1` |
| `skipped` | ⏭️ | Didn't run because its `if:` or `needs` wasn't met | `e2e` after `checks` failed; tests after `npm ci` failed |
| `cancelled` | 🚫 | Stopped before finishing | A newer push to the same PR (`concurrency`), a manual cancel, or a timeout |

The icons are defined in the summary script:

```js
const ICONS = { success: "✅", failure: "❌", skipped: "⏭️", cancelled: "🚫" };
const status = (o) => (o ? `${ICONS[o] ?? "❔"} ${o}` : "⚪ not run");
```

`⚪ not run` appears when an outcome is empty, which happens when the step never got the chance
to be evaluated.

## Status checks vs required status checks

| | Status check | Required status check |
|---|---|---|
| What it is | A result (job) that a workflow reports on a commit | A status check that branch protection names as mandatory |
| Where it is configured | In the workflow (`jobs.<id>`) | In **Settings → Branches → Branch protection rule** |
| Effect of failure | Red mark on the PR, merge still possible | Merge blocked |
| Effect if never reported | Nothing | PR waits for it forever ("Expected — Waiting for status to be reported") |
| In this repository | `checks`, `e2e` | `checks`, `e2e` on `main` |

The jobs have no `name:` key, so the check names are the job ids `checks` and `e2e`. If a job
id is renamed in `ci.yml`, the required check with the old name is never reported again, and
every PR to `main` stays blocked until the branch protection rule is updated.

## Branch protection rules
Branch protection is set in the repository settings, not in `ci.yml`. The rule on `main`:

| Setting | Value | Why |
|---|---|---|
| Protected branch | `main` | The branch that must always be releasable |
| Require a pull request before merging | Enabled | No direct pushes; every change goes through CI |
| Require approvals | Disabled | Single-developer bootcamp repository; the gate is automated |
| Require status checks to pass before merging | Enabled | Turns CI results into a gate |
| Required checks | `checks`, `e2e` | Both validation jobs must succeed |
| Require branches to be up to date before merging | Enabled | The PR must contain the latest `main`, so CI tested what will actually be merged |
| Do not allow bypassing the above settings | Enabled | Administrators are bound by the rule too |
| Allow force pushes | Disabled | History on `main` can't be rewritten |
| Allow deletions | Disabled | `main` can't be deleted |

## Pipeline architecture and job dependencies

```mermaid
flowchart TD
  PR[pull_request<br/>opened / synchronize / reopened] --> CG{concurrency<br/>ci-pr-&lt;PR&gt;<br/>cancel-in-progress}
  CG --> CHECKS

  subgraph CHECKS[Job: checks — 15 min]
    C1[checkout + setup-node 20] --> C2[npm ci<br/>id: install]
    C2 --> C3[Typecheck backend<br/>id: typecheck]
    C2 --> C4[Build frontend<br/>id: build]
    C2 --> C5[Server tests → junit-server.xml<br/>id: server_tests]
    C2 --> C6[Web tests → junit-web.xml<br/>id: web_tests]
    C5 & C6 --> C7[Upload Vitest JUnit reports<br/>if: !cancelled]
    C3 & C4 & C5 & C6 --> C8[Execution summary<br/>if: !cancelled]
  end

  CHECKS -- needs: checks<br/>runs only if checks = success --> E2E

  subgraph E2E[Job: e2e — 20 min]
    E1[checkout + setup-node 20] --> E2[npm ci]
    E2 --> E3[Install Chromium + deps]
    E3 --> E4[E2E tests<br/>id: e2e_tests]
    E4 --> E5[Upload Playwright artifacts<br/>if: !cancelled]
    E4 --> E6[Execution summary<br/>if: !cancelled]
  end

  C7 --> A1[(vitest-junit-pr-N-attempt-M)]
  E5 --> A2[(playwright-pr-N-attempt-M)]
  CHECKS --> S1[status check: checks]
  E2E --> S2[status check: e2e]
  S1 & S2 --> GATE{Branch protection<br/>on main}
```

The `checks` steps after `npm ci` run one after another; they are drawn side by side because
each depends only on the install having succeeded.

```yaml
  e2e:
    needs: checks
```

`needs` gives two things: ordering (`e2e` waits for `checks`) and short-circuiting (`e2e` is
skipped if `checks` didn't succeed). The slowest job, which installs a browser and starts three
web servers, only runs when the cheaper checks are already green.

## Step identifiers and outcomes
Every validation step in `checks` has an `id`, so later steps can read its result:

```yaml
      - name: Install dependencies
        id: install
        run: npm ci

      - name: Typecheck backend
        id: typecheck
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npx --no -- tsc -p server/tsconfig.json
```

| Expression part | Meaning |
|---|---|
| `!cancelled()` | Replaces the default `success()`, so the step still runs after an earlier check failed |
| `steps.install.outcome == 'success'` | But never runs without dependencies |

GitHub exposes two results per step:

| Field | Value |
|---|---|
| `steps.<id>.outcome` | The real result, before `continue-on-error` is applied |
| `steps.<id>.conclusion` | The result after `continue-on-error` |

No step uses `continue-on-error`, so both are the same here. The workflow reads `outcome`,
which is the honest result in either case.

The outcomes are passed to the summary step as environment variables, never interpolated into
the script body:

```yaml
        env:
          OUTCOME_INSTALL: ${{ steps.install.outcome }}
          OUTCOME_TYPECHECK: ${{ steps.typecheck.outcome }}
          OUTCOME_BUILD: ${{ steps.build.outcome }}
          OUTCOME_SERVER_TESTS: ${{ steps.server_tests.outcome }}
          OUTCOME_WEB_TESTS: ${{ steps.web_tests.outcome }}
```

## npm argument forwarding and reporters
The Vitest steps need to pass reporter options through **two** levels of `npm run`:

```yaml
      # The first "--" ends npm run's options; the second reaches the workspace's "vitest run".
      # With a single "--" the inner npm treats --reporter as its own config and Vitest never sees it.
      # outputFile is relative to each workspace's folder, so "../" points at the repo root.
      - name: Server tests
        id: server_tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:server -- -- --reporter=default --reporter=junit --outputFile.junit=../reports/results/junit-server.xml
```

```mermaid
flowchart LR
  A["npm run test:server -- -- --reporter=..."] -->|"first -- ends root npm options"| B["npm test -w server -- --reporter=..."]
  B -->|"second -- ends workspace npm options"| C["vitest run --reporter=default --reporter=junit --outputFile.junit=..."]
```

| Script | Defined in | Expands to |
|---|---|---|
| `test:server` | root `package.json` | `npm test -w server` |
| `test` | `server/package.json` | `vitest run` |
| `test:web` | root `package.json` | `npm test -w web` |
| `test` | `web/package.json` | `vitest run` |

| Vitest option | Effect |
|---|---|
| `--reporter=default` | Keeps the normal console output in the job log |
| `--reporter=junit` | Also writes JUnit XML |
| `--outputFile.junit=../reports/results/junit-server.xml` | Writes the XML file to the repository root's `reports/results/` (the workspace runs from `server/` or `web/`) |

Playwright reporters are not set in the workflow. They come from
`tests/e2e/playwright.config.ts`:

```ts
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: join(repoRoot, "playwright-report") }],
    ["json", { outputFile: join(repoRoot, "reports/results/playwright.json") }],
  ],
  retries: 0,
```

## JUnit XML reporting
JUnit XML is the common test-result format that most CI tools understand. Vitest writes
`tests`, `failures` and `errors` on the `<testsuites>` root, and `skipped` only on each
`<testsuite>`. For example, the start of a local `junit-server.xml`:

```xml
<testsuites name="vitest tests" tests="215" failures="0" errors="0" time="1.476">
    <testsuite name="src/app.test.ts" ... tests="2" failures="0" errors="0" skipped="0" time="0.029025375">
```

The summary script reads each count from the root if it's there, and otherwise sums it over
the suites. It never does both, so nothing is counted twice:

```js
for (const key of ["tests", "failures", "errors", "skipped"]) {
  const parse = (v) => (v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined);
  if (parse(rootAttrs[key]) !== undefined) { out[key] = parse(rootAttrs[key]); continue; }
  const vals = suites.map((s) => parse(s[key]));
  out[key] = suites.length && vals.every((v) => v !== undefined) ? vals.reduce((a, b) => a + b, 0) : undefined;
}
```

A missing file shows `report not found`, and an unreadable one shows
`report could not be parsed`. Counts are shown as `n/a` instead of a guessed number.

## Playwright reporting

| Output | Reporter / option | Used for |
|---|---|---|
| Console list | `list` | Job log |
| `playwright-report/` | `html` | Browsable report, downloaded from the artifact |
| `reports/results/playwright.json` | `json` | Machine-readable stats, read by the E2E summary and by the `failure-reporter` agent |
| `test-results/` | `outputDir` | Traces and screenshots, only for failed tests |

The E2E summary reads `stats` from the JSON report:

| Field | Meaning |
|---|---|
| `expected` | Tests that had the expected result (passed) |
| `unexpected` | Tests that failed |
| `flaky` | Tests that failed and then passed on retry (always 0 here, `retries: 0`) |
| `skipped` | Tests that were skipped |

## Artifacts and retention policies

```yaml
      - name: Upload Vitest JUnit reports
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: vitest-junit-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            reports/results/junit-server.xml
            reports/results/junit-web.xml
          if-no-files-found: warn
          retention-days: 14
```

```yaml
      - name: Upload Playwright artifacts
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: playwright-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            playwright-report/
            reports/results/playwright.json
            test-results/
          if-no-files-found: ignore
          retention-days: 14
```

| | Vitest JUnit | Playwright |
|---|---|---|
| Job | `checks` | `e2e` |
| Name | `vitest-junit-pr-<PR>-attempt-<n>` | `playwright-pr-<PR>-attempt-<n>` |
| Contents | `junit-server.xml`, `junit-web.xml` | HTML report, JSON report, failure traces |
| Uploaded when | Not cancelled (also after test failures) | Not cancelled (also after test failures) |
| Missing files | `warn`: annotation, step stays green | `ignore`: silent (`test-results/` is empty on a green run) |
| Retention | 14 days | 14 days |

- Uploading after a failure is the point: the report is most useful when something broke.
- The PR number and attempt in the name keep a **Re-run** from overwriting the first upload.
- After 14 days the artifact is deleted. Evidence that must outlive that should be recorded
  elsewhere (this document, the PR description).
- A run where `checks` fails uploads **one** artifact, because `e2e` never starts.

## Execution summary and `GITHUB_STEP_SUMMARY`
`GITHUB_STEP_SUMMARY` is a file path that the runner gives to each step. Markdown appended to
it appears on the run's **Summary** page. Each job ends with an `Execution summary` step:

```yaml
      # Reports only; the job's result still comes from the steps above.
      - name: Execution summary
        if: ${{ !cancelled() }}
```

The `checks` summary contains:

| Section | Content |
|---|---|
| Context | PR number, head commit, merge commit tested, run ID / attempt |
| Step outcomes | Install, backend type-check, frontend build, backend tests, frontend tests |
| JUnit counts | Tests / failures / errors / skipped for each XML file, or `n/a` with a note |

The `e2e` summary contains the PR, head commit, run, the `E2E tests` step outcome and the
Playwright `expected / unexpected / flaky / skipped` counts.

Design rules followed by both scripts:

- **Reporting only.** The script never calls `exit 1`, so it can't change the job result.
- **No guessing.** Counts come only from files written in this run. Anything missing is `n/a`.
- **No injection.** Workflow values are passed through `env:` and read with `process.env`. They
  are never pasted into the JavaScript with `${{ }}`.
- **Quoted heredoc** (`<<'EOF'`): bash doesn't expand `$` or backticks inside the script.

## Exit codes and error annotations
A `run` step fails when its last command exits non-zero (`bash -e` also stops at the first
failing command). `tsc`, `vite build`, `vitest run` and `playwright test` all exit with code 1
when they find errors.

GitHub reads **workflow commands** from step output. The one used in the fault injection:

```bash
echo "::error::Intentional quality gate failure"
exit 1
```

| Line | Effect |
|---|---|
| `::error::<message>` | Creates an **error annotation**, shown on the run summary and in the log. It does **not** fail the step by itself |
| `exit 1` | Fails the step, which fails the job |

Other annotation levels are `::warning::` and `::notice::`. An annotation is for people; the
exit code is what the gate reads.

## Controlled fault injection

### Why two pull requests
| | PR #7 — official | PR #8 — experiment |
|---|---|---|
| Source | `bootcamp/module-07-quality-gates` | `bootcamp/m07-fault-injection` |
| Target | `bootcamp/module-06-github-actions` | `main` |
| Purpose | Permanent Module 07 implementation | Show the gate blocking a merge, then recovering |
| Contains the fault | No | Yes, then its revert |

Branch protection is configured on `main`. PR #7 targets the Module 06 branch, which isn't
protected, so it can run CI but it can't demonstrate merge blocking. PR #8 targets `main` to
exercise the real rule. Keeping the experiment in its own PR also keeps the failing commit and
its revert out of the official implementation's history.

### What was injected
The fault was added to the **workflow**, not to application code or tests. A final step was
appended to the `checks` job:

```diff
+      - name: Controlled quality gate failure
+        run: |
+          echo "::error::Intentional quality gate failure"
+          exit 1
```

Changing a test or the app would also have worked, but it would have mixed two questions:
"is the code broken?" and "does the gate block?". A workflow-only fault tests the gate alone,
with zero risk to application behaviour, and is undone by removing five lines.

```mermaid
sequenceDiagram
  participant Dev as Developer
  participant GH as GitHub PR #8 (→ main)
  participant CI as CI workflow
  participant BP as Branch protection
  Dev->>GH: push fault-injection commit
  GH->>CI: run (synchronize)
  CI->>CI: checks: all tests pass, then exit 1 → failure
  CI-->>CI: e2e: skipped (needs: checks)
  CI->>GH: checks = failure, e2e = skipped
  GH->>BP: evaluate required checks
  BP-->>GH: "Merging is blocked due to failing merge requirements."
  Dev->>GH: push git revert commit
  GH->>CI: run (synchronize)
  CI->>GH: checks = success, e2e = success
  GH->>BP: evaluate required checks
  BP-->>GH: Merge button enabled
```

### Why the JUnit reports show passing tests while the workflow fails
The injected step runs **after** the tests and the summary. By then, backend (215) and
frontend (178) tests had already passed and their JUnit XML files had been written and
uploaded. JUnit XML describes the **tests**, not the **job**. The `checks` summary also
lists only the five validation steps, not the injected one, so its outcome table is all green
too. The job fails only because of the extra step's `exit 1`.

This is the difference between test results and the gate decision:

| Source | Reported | Why |
|---|---|---|
| `junit-server.xml` / `junit-web.xml` | 0 failures | No test failed |
| Execution summary | All five steps ✅ | The injected step isn't one of them |
| `checks` job | ❌ failure | A step in the job exited 1 |
| Branch protection | Blocked | `checks` is required and didn't succeed |

### Why a skipped `e2e` doesn't block on its own
When `checks` fails, `e2e` is **skipped** by `needs`. GitHub documents that a skipped job
reports its status as success for the purpose of required checks, so it does **not** block a
merge even when it's required. The block in PR #8 came from `checks` being a required check
in the `failure` state. That's why **both** jobs are required: `checks` blocks when the cheap
checks fail, and `e2e` blocks when the E2E tests themselves fail.

### Recovery using `git revert`
The fault was removed with a new commit, not by rewriting history:

```bash
git revert --no-edit 88290eb
git push
```

| | `git revert` | `git reset` + force push |
|---|---|---|
| History | Kept; adds an inverse commit | Rewritten |
| Safe on shared branches | Yes | No |
| Allowed on `main` here | Yes (through a PR) | No (force push is disabled) |
| Audit trail | Fault and fix are both visible | Fault disappears |

Pushing the revert triggered a new run (`synchronize`). Because of `concurrency`, any run
still in progress for PR #8 would have been cancelled.

## Real execution evidence
Repository: [`miguelmuuklabs/bookmarks`](https://github.com/miguelmuuklabs/bookmarks).
The values below were provided from the GitHub UI for these runs. They were not re-measured
while writing this document.

### Links
| Item | Link |
|---|---|
| PR #7 (official) | <https://github.com/miguelmuuklabs/bookmarks/pull/7> |
| PR #8 (fault injection) | <https://github.com/miguelmuuklabs/bookmarks/pull/8> |
| Run 50078919767 (PR #7, success) | <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767> |
| Run 50081451695 (PR #8, fault) | <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695> |
| Run 50082067689 (PR #8, recovery) | <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689> |

### Summary of the three runs
| | PR #7 — official | PR #8 — fault | PR #8 — recovery |
|---|---|---|---|
| Execution ID | 50078919767 | 50081451695 | 50082067689 |
| Commit | — | `88290eb` | — |
| Backend tests (Vitest) | 215 passed | 215 passed | — |
| Frontend tests (Vitest) | 178 passed | 178 passed | — |
| E2E tests (Playwright) | 136 passed | not run | 136 expected, 0 unexpected, 0 flaky, 0 skipped |
| `checks` | success, 36 s | **failure** | success |
| `e2e` | success, 2 min 6 s | **skipped** | success |
| Artifacts | 2 | 1 | 2 |
| Total duration | — | 27 s | 2 min 12 s |
| Merge | — (target not protected) | **Blocked** | **Merge button enabled** |

"—" means the value wasn't recorded. Total tests passed in the official run:
215 + 178 + 136 = **529**.

Message shown by GitHub on PR #8 during the fault run:

> Merging is blocked due to failing merge requirements.

### Verified evidence vs. not verified
| Claim | Status |
|---|---|
| The workflow content in this document | Verified: copied from `.github/workflows/ci.yml` |
| The fault injection diff and its revert | Verified in local git history (see the note below) |
| PR #8 branch contains Module 07 plus the fault and its revert, and is 0 commits behind `main` | Verified with `git rev-list` against `origin/main` |
| After the revert, the PR #8 branch tree equals the Module 07 branch tree | Verified: `git diff` between the two remote branches is empty |
| Test counts, statuses, durations, artifact counts, merge state, GitHub message | Reported from the GitHub UI; not re-checked here |
| Contents of the downloaded artifacts | **Not inspected.** Only the artifact count is reported |
| Local `reports/results/junit-*.xml` | These come from a **local** run (local hostname), not from a CI artifact |

> **Commit hash note.** In the local clone, the fault-injection commit is `c969dd7`
> (`test: inject controlled quality gate failure`) and the revert is `669e164`, whose message
> says `This reverts commit c969dd71e68e…`. The hash `88290eb` reported for the fault run is
> not present in the local clone. A plausible but unconfirmed explanation is that `88290eb` is
> the merge commit GitHub tested for the `pull_request` event (the "Merge commit tested" row of
> the summary), not the branch commit. Check the run's summary to confirm.

### Runtime deprecation warnings
The runs showed Node.js deprecation warnings. These are about the **JavaScript runtime that
GitHub Actions uses to execute the actions themselves** (`actions/checkout@v4`,
`actions/setup-node@v4`, `actions/upload-artifact@v4`), which run on the runner's bundled
Node.js. They are **not** about the project:

| | Actions runtime | Project runtime |
|---|---|---|
| Set by | Each action's `action.yml` (`runs.using`) | `actions/setup-node` with `node-version: 20` |
| Runs | The action's own code | `npm ci`, `tsc`, Vite, Vitest, Playwright, the summary scripts |
| Fixed by | Upgrading the action to a release built for a newer runtime | Changing `node-version` in `ci.yml` |

The warnings didn't fail any job. The exact wording wasn't recorded in this document; copy it
from the run's annotations if it's needed.

## Security considerations
- **Least privilege**: `permissions: contents: read`. The workflow can't push, comment or
  change settings. Artifact upload uses the runner's own token.
- **`pull_request`, not `pull_request_target`**: PR code never runs with write access or
  secrets. No custom secrets are used.
- **No script injection**: summary scripts receive `${{ }}` values only through `env:`, and the
  heredoc is quoted.
- **Gate can't be bypassed**: "Do not allow bypassing" includes administrators; force pushes and
  deletions on `main` are disabled.
- **Artifacts are readable** by anyone with read access to the repository for 14 days. They
  hold test names, test data from temporary databases, and (on failures) screenshots and
  traces. Nothing secret is expected in them.
- **Actions are pinned to major tags** (`@v4`), not commit SHAs. A SHA pin would be stricter.

## Limitations
- **No approvals required.** A green CI is enough to merge; there is no human review gate.
- **The workflow file is part of the PR.** A PR can edit `ci.yml` itself, for example to delete
  a test step, and its own run will use the edited file. Branch protection checks that
  `checks` and `e2e` succeeded, not what they ran. Review of workflow changes is the only guard;
  a `CODEOWNERS` rule with required review would close this.
- **Job names are the contract.** Renaming a job breaks the required check.
- **Skipped means success** for required checks. A future `if:` on a whole job could silently
  turn a required check into a pass.
- **The injected step is not in the summary table**, so a failure in a step outside the five
  listed ones shows a red job with an all-green summary. The fault injection demonstrated
  exactly this.
- **`if-no-files-found: ignore`** on the Playwright upload can hide a missing report.
- **14-day retention**: artifacts from the evidence runs will expire.
- **CI runs only on `pull_request`.** A push to `main` (only possible through a merged PR here)
  doesn't run CI on its own.
- **Evidence gaps**: see [Verified evidence vs. not verified](#verified-evidence-vs-not-verified).
  The `origin` remote of the local clone points to a different owner than
  `miguelmuuklabs/bookmarks`, so the links above weren't cross-checked from this clone. If an
  "Execution ID" is a job ID rather than a run ID, its link has the form
  `/actions/runs/<run-id>/job/<job-id>` instead.

## Step-by-step reproduction guide

### 1. Configure branch protection on `main`
1. **Settings → Branches → Add branch protection rule** (or **Rulesets**), pattern `main`.
2. Enable **Require a pull request before merging**; leave **Require approvals** off.
3. Enable **Require status checks to pass before merging** and
   **Require branches to be up to date before merging**.
4. Search and add `checks` and `e2e`. They appear only after the workflow has run at least once
   in the repository.
5. Enable **Do not allow bypassing the above settings**. Leave **Allow force pushes** and
   **Allow deletions** off. Save.

### 2. Run the official implementation
1. Open a PR from `bootcamp/module-07-quality-gates`.
2. Wait for `checks`, then `e2e`.
3. On the run page, read both **Execution Summary** sections and check that the **Artifacts**
   list shows `vitest-junit-pr-<n>-attempt-1` and `playwright-pr-<n>-attempt-1`.

### 3. Inject a controlled fault
```bash
git switch bootcamp/module-07-quality-gates
git switch -c bootcamp/m07-fault-injection
# Append the "Controlled quality gate failure" step at the end of the checks job in ci.yml
git add .github/workflows/ci.yml
git commit -m "test: inject controlled quality gate failure"
git push -u origin bootcamp/m07-fault-injection
```
Open a PR to `main`. Expected: `checks` ❌, `e2e` ⏭️, one artifact, the
`Intentional quality gate failure` annotation, and the merge box saying merging is blocked.

### 4. Recover
```bash
git revert --no-edit <fault-commit-sha>
git push
```
Expected: a new run, `checks` ✅, `e2e` ✅, two artifacts, merge button enabled.
Close PR #8 without merging if it was only an experiment.

### 5. Reproduce the reports locally (optional)
```bash
npm ci
npm run test:server -- -- --reporter=default --reporter=junit --outputFile.junit=../reports/results/junit-server.xml
npm run test:web -- -- --reporter=default --reporter=junit --outputFile.junit=../reports/results/junit-web.xml
npm run test:e2e
```
The files go to `reports/results/`, `playwright-report/` and `test-results/`, which are all
gitignored.

## Final deliverables

| Deliverable | Location |
|---|---|
| Quality-gate workflow (JUnit reporting, artifacts, step outcomes, execution summaries) | `.github/workflows/ci.yml` (commit `75ab4b6`) |
| Official implementation PR | [PR #7](https://github.com/miguelmuuklabs/bookmarks/pull/7) |
| Fault injection and recovery PR | [PR #8](https://github.com/miguelmuuklabs/bookmarks/pull/8) |
| Branch protection on `main` | Repository settings (see [Branch protection rules](#branch-protection-rules)) |
| Evidence runs | 50078919767, 50081451695, 50082067689 |
| This document | `docs/bootcamp/module-07-quality-gates.md` |

## Conclusions
- CI becomes a quality gate only when branch protection requires its checks. The workflow
  reports; the rule enforces.
- PR #8 showed the gate working end to end: a failing required check blocked the merge to
  `main`, and a `git revert` restored a green, mergeable state without rewriting history.
- Test reports and gate decisions answer different questions. All 393 unit and integration
  tests passed in the fault run, yet the job failed correctly because a step exited non-zero.
- `e2e` being skipped did not block anything on its own; `checks` being required did. Both jobs
  must stay required.
- Reports, artifacts and step summaries make each run explainable without reading raw logs,
  within the limits listed above.
