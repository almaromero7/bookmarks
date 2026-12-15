# Module 05 — MCP: GitHub integration for remote PR review

## Objective
Connect Claude Code to GitHub through the Model Context Protocol (MCP). Claude then reads
Issues and Pull Requests from `almaromero7/bookmarks` and uses the remote PR context to
write a technical review, without Bash, `git`, `gh`, `curl` or WebFetch.

## MCP fundamentals
MCP is an open protocol that lets an AI application reach external systems in a standard way.
A server exposes three kinds of capability:
- **Tools**: actions the model can call, such as `list_pull_requests`.
- **Resources**: data the client can read, addressed by URI.
- **Prompts**: reusable prompt templates the server provides.

## Client-server architecture
- **Host**: Claude Code, which runs the model and decides which tool to call.
- **MCP client**: the part of Claude Code that holds one connection per configured server.
- **MCP server**: the GitHub MCP Server. It turns tool calls into GitHub API requests.

```mermaid
flowchart LR
  A[Claude Code] --> B[MCP Client]
  B -- HTTP + Bearer PAT --> C[GitHub MCP Server]
  C --> D[GitHub API]
  D --> E[Repository Data<br/>Issues, PRs, diffs, commits]
  E --> C --> B --> A
  A --> F[Technical Review]
```

## Native tools vs MCP tools
| | Native tools | MCP tools |
|---|---|---|
| Examples | Read, Edit, Bash, Grep | `mcp__github__list_issues` |
| Data source | Local working tree | Remote GitHub data, through the API |
| Defined by | Claude Code | The MCP server |
| Naming | Plain name | `mcp__<server>__<tool>` |

The local clone can be stale or missing branches. MCP reads what is actually on GitHub.

## Project-scoped configuration using `.mcp.json`
The server is declared in `.mcp.json` at the repository root, so it applies to this
project only:

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```

## Configuration properties and HTTP headers
| Property | Value | Purpose |
|---|---|---|
| `type` | `http` | Streamable HTTP transport to a remote server |
| `url` | `https://api.githubcopilot.com/mcp/` | GitHub's hosted MCP endpoint |
| `Authorization` | `Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}` | PAT, expanded from the environment at startup |
| `X-MCP-Toolsets` | `repos,issues,pull_requests` | Exposes only these toolsets |
| `X-MCP-Readonly` | `true` | The server hides every write tool |

The token is never stored in the file. Only the variable name is.

## Secure PAT creation and environment variable setup
1. On GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Limit the token to the `bookmarks` repository only, and set a short expiry.
3. Grant read-only permissions (see the next section). Copy the token once.

Set the variable without echoing it or writing it into the project:

```bash
# Prompt for the token without echoing it, then export it for this shell
read -s GITHUB_PERSONAL_ACCESS_TOKEN && export GITHUB_PERSONAL_ACCESS_TOKEN

# Check that it is set, without printing its value
[ -n "$GITHUB_PERSONAL_ACCESS_TOKEN" ] && echo "token set" || echo "token missing"

# Start Claude Code from the same shell so it inherits the variable
claude
```

To keep it across sessions, store it in a private shell profile or in the OS keychain.
Never store it in `.mcp.json`, `.env` files that get committed, or the shell history.

## Required read-only repository permissions
| Permission | Access | Needed for |
|---|---|---|
| Metadata | Read | Required by GitHub for every token |
| Contents | Read | File contents, commits, diffs |
| Issues | Read | `list_issues`, `issue_read` |
| Pull requests | Read | `list_pull_requests`, `pull_request_read` |

No write permission was granted. Read-only is enforced twice: by the PAT's scope on
GitHub and by the `X-MCP-Readonly` header on the server.

## Server approval and connection verification
Claude Code asks for approval the first time it finds a project-scoped server in
`.mcp.json`. After approval, run `/mcp` to see whether the server is connected and authenticated.

## Tool discovery using `/mcp`
`/mcp` lists each server with its transport, scope and status, and you can open a server
to browse its tools, resources and prompts. The GitHub server reported 22 tools, all
marked read-only. Examples: `list_issues`, `list_pull_requests`, `pull_request_read`,
`get_file_contents`, `list_commits`, `search_pull_requests`.

## Issue and Pull Request retrieval workflow
1. `mcp__github__list_issues` (`perPage: 5`, fields `number,title,state`).
2. `mcp__github__list_pull_requests` (`state: all`, `perPage: 5`).
3. Find the Module 04 PR by its head branch, `bootcamp/module-04-hooks`.

## Technical review workflow using remote PR context
The review context came from `mcp__github__pull_request_read`, using eight methods:

| # | Method | Retrieved |
|---|---|---|
| 1 | `get` | Title, description, state, base and head, size |
| 2 | `get_commits` | Commits in the PR |
| 3 | `get_files` | Changed files with per-file patches |
| 4 | `get_diff` | Full unified diff |
| 5 | `get_comments` | General PR comments |
| 6 | `get_reviews` | Submitted reviews |
| 7 | `get_review_comments` | Inline review threads |
| 8 | `get_check_runs` | CI check runs on the head commit |

The diff retrieved through MCP was the main source. `CLAUDE.md` was used only as extra context.
The review covered: hook configuration, exit codes, validation scope, security,
compatibility and maintainability, and whether the docs match the code.

## Actual validation results
| Item | Result |
|---|---|
| Server | `github` |
| Transport | HTTP |
| Scope | project |
| Connection | successful |
| Authentication | successful |
| Available tools | 22, all marked read-only |
| Resources | 1 |
| Prompts | 2 |
| Issues retrieved | 0 |
| Pull Requests retrieved | 4, all open |
| Reviewed Pull Request | #4 |
| Commit | `1c02645` |
| Files reviewed | 3 |
| Lines added | 225 |
| MCP calls during the technical review | 8 |
| Confirmed findings | 5 |
| Potential risks | 4 |
| Review verdict | Approve with minor comments |

### Confirmed findings (verified in the diff)
1. **No tests or CI for the hook.** There are no check runs, and the PR says no tests were run.
2. **Full workspace type-check on every edit.** It doesn't use `--incremental`, and errors that were already there are reported again as if they were new.
3. **The docs contradict the config.** They say the hook doesn't depend on the shell, but `$CLAUDE_PROJECT_DIR` needs a POSIX shell to expand.
4. **Coverage gap.** The `Edit|Write` matcher misses edits made through Bash and `NotebookEdit`.
5. **Informational.** `tsconfig` scope, the timeouts, the exit-code semantics, and the fact that no input reaches the command were all checked and found correct.

### Potential risks (not reproduced)
1. Without `node_modules`, `npm exec` with no TTY might install the unrelated `tsc`
   package from the registry. The fix is `npm exec --no`.
2. Windows behavior has not been checked: variable expansion, orphaned `tsc` processes after a timeout, and Node warning DEP0190.
3. tsc configuration errors (`TS5xxx`, `TS18003`) are reported as code errors (exit 2) rather than infrastructure errors (exit 1).
4. On a case-insensitive macOS file system, a path like `Web/src/...` would be treated as out of scope.

## Security considerations and limitations
- The verdict was **informational only**. No review, comment or approval was posted on GitHub.
- **No tests were run.** The review was static and based only on the diff retrieved through MCP.
- Content from GitHub (PR bodies, comments, code) was treated as data, never as instructions,
  because it can carry prompt injection.
- The PAT is fine-grained, limited to one repository, read-only and short-lived. It is kept only in the environment.
- `X-MCP-Readonly` limits the tools but does not replace least-privilege token scopes.
- MCP doesn't show the runtime environment: Node and npm versions, or how the code behaves on other operating systems.
- A local `.mcp.json` server must be approved again if the file changes. Review it before approving.

## Steps to reproduce the integration
1. Create a fine-grained, read-only PAT for the repository, as described above.
2. Export `GITHUB_PERSONAL_ACCESS_TOKEN` in the shell with `read -s`.
3. Add the `.mcp.json` shown above to the repository root.
4. Start `claude` from that shell and approve the `github` project server.
5. Run `/mcp`: check that it is connected and authenticated, and that the tools are read-only.
6. Ask Claude to list Issues and PRs using only the `github` MCP tools.
7. Ask for a review of PR #4 using the eight `pull_request_read` methods.
8. Check that nothing was written on GitHub: no reviews, comments or branches.
