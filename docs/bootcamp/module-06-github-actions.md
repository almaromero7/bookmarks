# Module 06 — GitHub Actions: Continuous Integration for pull requests

## Objective
Every pull request gets checked automatically before it is merged. The workflow installs the
project from scratch on a clean GitHub-hosted machine. It then type-checks the backend, builds
the frontend, and runs the server, web and end-to-end (E2E) test suites. The result shows up
on the PR as a pass or fail check, and the Playwright reports are kept as downloadable
artifacts.

The workflow lives in `.github/workflows/ci.yml`. All snippets below are copied from that file.

## Continuous Integration in this project
Continuous Integration (CI) means every proposed change is built and tested the same way, on a
machine nobody configured by hand. Before this module, "the tests pass" meant they passed on
someone's laptop. Now `npm ci` and the test commands from `CLAUDE.md` run on every PR, against
a fresh install.

| Local command (from `package.json`) | What CI runs |
|---|---|
| `npm run test:server` | Vitest in the `server` workspace |
| `npm run test:web` | Vitest in the `web` workspace |
| `npm run test:e2e` | Playwright with `tests/e2e/playwright.config.ts` |
| `npm run e2e:install` | `playwright install chromium` (CI adds `--with-deps`) |
| `npm run build -w web` | `tsc && vite build` in the `web` workspace |

## Architecture

```mermaid
flowchart TD
  PR[Pull request event<br/>opened / synchronize / reopened] --> C{Concurrency group<br/>ci-pr-&lt;PR number&gt;}
  C -- newer run cancels older --> CHECKS

  subgraph CHECKS[Job: checks — ubuntu-latest, 15 min]
    A1[actions/checkout@v4] --> A2[actions/setup-node@v4<br/>Node 20 + npm cache]
    A2 --> A3[npm ci]
    A3 --> A4[Typecheck backend<br/>tsc -p server/tsconfig.json]
    A3 --> A5[Build frontend<br/>npm run build -w web]
    A3 --> A6[Server tests]
    A3 --> A7[Web tests]
  end

  CHECKS -- needs: checks<br/>only if checks succeeded --> E2E

  subgraph E2E[Job: e2e — ubuntu-latest, 20 min]
    B1[actions/checkout@v4] --> B2[actions/setup-node@v4]
    B2 --> B3[npm ci]
    B3 --> B4[Install Chromium + system deps]
    B4 --> B5[npm run test:e2e]
    B5 --> B6[actions/upload-artifact@v4<br/>unless cancelled]
  end

  B6 --> ART[(Artifact:<br/>playwright-pr-N-attempt-M)]
  CHECKS --> STATUS[PR check status]
  E2E --> STATUS
```

The four steps after `npm ci` in `checks` run one after another. They are drawn side by side
because each one depends only on the install having worked, not on the step before it (see
[Exit codes and failure handling](#exit-codes-and-failure-handling)).

## YAML basics
A workflow is a YAML file in `.github/workflows/`. GitHub reads every file in that folder.
YAML is indentation-sensitive: two spaces per level, never tabs. The top-level keys used here
are:

| Key | Purpose |
|---|---|
| `name` | Name shown in the Actions tab and on the PR check |
| `on` | Events that start the workflow |
| `permissions` | Scopes given to the automatic `GITHUB_TOKEN` |
| `concurrency` | Which runs can't overlap |
| `jobs` | The units of work, each on its own runner |

## Triggers

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened]
```

- `opened`: a PR is created.
- `synchronize`: new commits are pushed to the PR branch.
- `reopened`: a closed PR is reopened.

For `pull_request`, GitHub checks out a **merge commit**: the PR branch merged into the
current base branch. So CI tests the result of merging, not the branch on its own.

The workflow does **not** run on `push` to `main`, on a schedule, or by hand
(`workflow_dispatch`). See [Limitations](#limitations).

## Jobs
There are two jobs: `checks` and `e2e`. Each job gets a new, empty virtual machine, so nothing
on disk is shared between them. That is why `e2e` checks out the code and runs `npm ci` again.

```yaml
jobs:
  checks:
    runs-on: ubuntu-latest
    timeout-minutes: 15
  ...
  e2e:
    needs: checks
    runs-on: ubuntu-latest
    timeout-minutes: 20
```

`timeout-minutes` stops a job that hangs, for example a Playwright `webServer` that never
starts. Without it, GitHub's default limit is 360 minutes.

## Steps
A step is either an **action** (`uses`) or a **shell command** (`run`). Steps in a job run in
order, on the same machine, and share its file system.

### `uses`, `with` and `run`

```yaml
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm

      - name: Install dependencies
        id: install
        run: npm ci
```

| Key | Meaning |
|---|---|
| `uses` | Runs a published action, pinned here to a major version tag (`@v4`) |
| `with` | Inputs for that action, such as `node-version` |
| `run` | A shell command, run with `bash` on Linux runners |
| `name` | Label shown in the log; without it GitHub shows the command |
| `id` | Lets later steps read this step's result (`steps.install.outcome`) |

## Runners
`runs-on: ubuntu-latest` picks a GitHub-hosted Linux virtual machine. It comes with Git, Node
and common build tools already installed. `actions/setup-node` still pins Node 20 so the
version doesn't change when the image changes. Both jobs use the same runner label, so they
run on the same kind of machine.

## Variables and expressions
The workflow doesn't declare its own `env:` or repository variables. It uses only values
GitHub provides, through `${{ }}` expressions:

| Expression | Where | Value |
|---|---|---|
| `github.event.pull_request.number` | `concurrency.group`, artifact name | The PR number |
| `github.run_attempt` | Artifact name | 1 on the first run, 2+ on "Re-run jobs" |
| `steps.install.outcome` | `if:` in `checks` | `success`, `failure`, `cancelled` or `skipped` |
| `cancelled()` | `if:` conditions | `true` once the run is being cancelled |

The runner also sets the environment variable `CI=true`. The Playwright config reads it:

```ts
forbidOnly: !!process.env.CI,
```

So a stray `test.only` fails the E2E run in CI instead of quietly skipping the other tests.

## Secrets and `GITHUB_TOKEN`
The workflow uses **no custom secrets**. Nothing is read from `secrets.*`, and no token is
written into the YAML. The GitHub MCP token from module 05 (`GITHUB_PERSONAL_ACCESS_TOKEN`)
is a local environment variable and is **not** used by CI.

For every run, GitHub automatically creates a short-lived `GITHUB_TOKEN`. It expires when the
job ends. `actions/checkout` uses it to clone the repository. Its scopes are set by the
`permissions` block.

## Permissions

```yaml
permissions:
  contents: read
```

This is least privilege. The token can read the code and nothing else. Every scope that isn't
listed is set to `none`, so the workflow can't push commits, comment on the PR, or change
issues or releases, even if a step were compromised. On PRs from forks, GitHub also limits the
token to read-only and doesn't pass any secrets.

Uploading artifacts doesn't need an extra permission. `actions/upload-artifact` uses a
separate runtime token that the runner provides.

## `npm ci`
`npm ci` is the install command meant for CI:

- It installs exactly what `package-lock.json` says and fails if the lock file and
  `package.json` disagree. It never rewrites the lock file.
- It deletes any existing `node_modules` first, so every install starts clean.
- It installs both workspaces (`server`, `web`) from the root, because the root `package.json`
  declares `"workspaces": ["server", "web"]`.

`package-lock.json` is committed to the repository, which `npm ci` needs. Note that
`.gitignore` also lists `package-lock.json`. Git keeps tracking a file it already tracks, so
this doesn't break CI today. But a fresh clone that deletes and regenerates the lock file
would not stage it again without `git add -f`.

## Cache

```yaml
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
```

`cache: npm` saves npm's download cache (`~/.npm`), keyed on a hash of `package-lock.json`.
It does **not** save `node_modules`, so `npm ci` still runs every time. It just downloads less
when the lock file hasn't changed. When the lock file changes, the key changes and the cache
is rebuilt.

The Playwright browser download (`~/.cache/ms-playwright`) is **not** cached. Every `e2e` run
downloads Chromium again.

## Concurrency

```yaml
concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```

All runs for the same PR share one group. When a new commit is pushed while CI is still
running, the older run is cancelled and only the latest commit is tested. Runs for different
PRs use different groups and don't affect each other.

## `needs`: job ordering

```yaml
  e2e:
    needs: checks
```

`e2e` starts only after `checks` **succeeds**. If type-checking, the build or a unit test
fails, `e2e` is skipped. This saves the slowest job (browser install plus three web servers)
when the change is already known to be broken.

## Static analysis
The project has no linter. Static analysis in CI means TypeScript type-checking, in two
places:

```yaml
      - name: Typecheck backend
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npx --no -- tsc -p server/tsconfig.json

      - name: Build frontend
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run build -w web
```

- **Backend**: `server/tsconfig.json` sets `"strict": true` and `"noEmit": true`, so `tsc`
  only checks types and writes nothing. `npx --no` stops `npx` from downloading a package
  from the registry if `tsc` isn't installed locally. Without it, a missing dependency could
  quietly pull in an unrelated `tsc` package.
- **Frontend**: the `web` build script is `tsc && vite build`. It type-checks first, and a
  type error stops the build before Vite runs.

## Tests

```yaml
      - name: Server tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:server

      - name: Web tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:web
```

Both run `vitest run`: one pass, no watch mode.

E2E tests run in the second job:

```yaml
      - name: Install Chromium and system dependencies
        run: npm run e2e:install -- --with-deps

      - name: E2E tests
        run: npm run test:e2e
```

- `--` passes `--with-deps` through `npm run` to `playwright install chromium`. That also
  installs the Linux system libraries Chromium needs, which a bare runner doesn't have.
- `tests/e2e/playwright.config.ts` starts three web servers itself: the API on `:3001`, a
  legacy API on `:3002` with a pre-tags database, and Vite on `:5173`. Each gets a fresh
  temporary SQLite directory. The workflow doesn't start any servers.
- `workers: 1` and `retries: 0`: tests run one at a time and a flaky test fails right away
  instead of being retried.

## Artifacts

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

| Path | Written by (Playwright config) | Contents |
|---|---|---|
| `playwright-report/` | `html` reporter | Browsable HTML report |
| `reports/results/playwright.json` | `json` reporter | Machine-readable results, also read by `failure-reporter` |
| `test-results/` | `outputDir` | Traces and screenshots, **only for failed tests** |

- `if: ${{ !cancelled() }}` uploads even when the E2E tests failed. That is when the report
  matters most.
- The artifact name includes the PR number and the attempt, so a re-run doesn't overwrite the
  earlier upload.
- `if-no-files-found: ignore`: if a path is missing (for example, `test-results/` when every
  test passed), the step still succeeds. So a green upload step does **not** prove each path
  was uploaded. Check the artifact's contents.
- Artifacts are deleted after 14 days.
- Only the `e2e` job uploads artifacts. Vitest output from `checks` is only in the job log.

## Exit codes and failure handling
A `run` step fails when its command exits with a non-zero code. `tsc`, `vite build`,
`vitest run` and `playwright test` all exit non-zero on errors or failed tests.

By default, a failed step skips every later step in its job. `checks` changes that:

```yaml
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
```

| Situation | Effect |
|---|---|
| `npm ci` fails | All four checks are skipped; nothing can run without dependencies |
| Typecheck fails | Build, server tests and web tests **still run**; the job is marked failed |
| Any check fails | `checks` fails, so `e2e` is skipped (`needs`) |
| E2E tests fail | Artifacts are still uploaded; `e2e` fails |
| A newer commit is pushed | The run is cancelled; `!cancelled()` skips the remaining steps |

So one run reports **every** broken check, not only the first. The job, and the PR check,
fails if any step failed.

The `e2e` job doesn't use this pattern for its install and test steps. If `npm ci` or the
browser install fails there, the remaining steps are skipped. The upload step still runs
because of `!cancelled()`, and `if-no-files-found: ignore` keeps it green.

## Actual results

> **Evidence pending.** The values below will be filled in from observed runs. Nothing in this
> section is assumed. Empty cells mean no evidence was provided.

### Local run

| Item | Result |
|---|---|
| Command(s) | _pending_ |
| Server tests | _pending_ |
| Web tests | _pending_ |
| E2E tests | _pending_ |
| Backend typecheck | _pending_ |
| Frontend build | _pending_ |

### GitHub Actions run

| Item | Result |
|---|---|
| Pull request | _pending_ |
| Commit | _pending_ |
| Run / attempt | _pending_ |
| `checks` job | _pending_ |
| `e2e` job | _pending_ |
| Duration | _pending_ |
| Artifact uploaded | _pending — confirm only from the run's Artifacts list_ |
| Artifact contents verified | _pending_ |

### Runtime warnings

_Pending: record here, word for word, any annotation GitHub shows about the Node.js runtime
of `actions/checkout@v4`, `actions/setup-node@v4` or `actions/upload-artifact@v4`. If none
appears in the run, write "No runtime warning observed."_

## Security considerations
- **Least-privilege token**: `permissions: contents: read`. CI can't write to the repository.
- **No secrets**: nothing to leak in logs, and fork PRs behave the same as internal ones.
- **`pull_request`, not `pull_request_target`**: the PR's code runs with the PR's own limited
  context, never with base-repository write access or secrets.
- **`npm ci` with a committed lock file**: dependency versions can't drift between runs.
- **`npx --no`**: no surprise package downloads during type-checking.
- **Action pinning**: actions are pinned to major tags (`@v4`), not commit SHAs. A tag can be
  moved by the action's owner. Pinning to a full SHA would be stricter. All three actions are
  official `actions/*` actions maintained by GitHub.
- **Artifacts** may include screenshots and traces of the app. They only contain test data
  from temporary databases, and they expire after 14 days.

## Limitations
- Runs only on pull requests. A direct push to `main`, or a merge, doesn't trigger CI. There
  is no manual trigger (`workflow_dispatch`).
- Branch protection (making the check required before merge) is set in the repository
  settings, not in this file. This document doesn't cover it.
- Only Chromium, only Linux, only Node 20.
- No linter and no test coverage report. Static analysis is type-checking only.
- `node_modules` isn't shared between jobs, so `e2e` repeats the full `npm ci`. Playwright
  browsers aren't cached.
- Vitest results aren't saved as artifacts, only in logs.
- `if-no-files-found: ignore` can hide a missing report.
- `package-lock.json` is listed in `.gitignore` even though it's tracked (see [`npm ci`](#npm-ci)).
- Actions are pinned to major-version tags, not SHAs.

## Steps to reproduce

### Locally (the same commands CI runs)
From the repository root, with Node 20:

```bash
npm ci
npx --no -- tsc -p server/tsconfig.json
npm run build -w web
npm run test:server
npm run test:web
npm run e2e:install            # first time only; CI adds -- --with-deps on Linux
npm run test:e2e
```

Ports 3001, 3002 and 5173 must be free for the E2E run. Reports are written to
`playwright-report/`, `reports/results/playwright.json` and `test-results/`, which are all
gitignored.

### On GitHub
1. Push a branch that contains `.github/workflows/ci.yml`.
2. Open a pull request. The **Continuous Integration** workflow starts (`opened`).
3. Open the PR's **Checks** tab, or **Actions → Continuous Integration**, and follow the
   `checks` job, then `e2e`.
4. Push another commit to the branch. A new run starts (`synchronize`) and the older one is
   cancelled if it's still running.
5. When `e2e` finishes, open the run summary and look under **Artifacts** for
   `playwright-pr-<number>-attempt-<n>`. Download it and check which of the three paths it
   contains.
6. To check failure handling, push a commit with a deliberate type error in `server/src`. The
   typecheck step fails, the other three checks still run, and `e2e` is skipped.
