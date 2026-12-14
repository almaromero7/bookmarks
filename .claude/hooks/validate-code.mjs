#!/usr/bin/env node
// PostToolUse hook: type-checks the web workspace after Claude edits
// a .ts/.tsx file under web/src. Reports errors; never fixes them.
//
// Exit codes:
//   0 - check passed, or the edited file is out of scope
//   1 - infrastructure error (bad input, npm/tsc could not run, timeout)
//   2 - TypeScript errors found (details on stderr, fed back to Claude)

import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

const TAG = "[validate-code]";
// Must stay below the hook timeout in .claude/settings.json (120 s).
const TSC_TIMEOUT_MS = 90_000;
const isWindows = process.platform === "win32";

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

function fail(code, message) {
  process.stderr.write(`${TAG} ${message}\n`);
  process.exit(code);
}

function isInScope(projectDir, filePath) {
  const absolute = path.resolve(projectDir, filePath);
  let relative = path.relative(projectDir, absolute).split(path.sep).join("/");
  // Windows paths are case-insensitive.
  if (isWindows) relative = relative.toLowerCase();
  if (relative.startsWith("../") || path.isAbsolute(relative)) return false;
  return relative.startsWith("web/src/") && /\.tsx?$/.test(relative);
}

async function main() {
  let event;
  try {
    event = JSON.parse(await readStdin());
  } catch (err) {
    fail(1, `Infrastructure error: could not parse hook event from stdin (${err.message}).`);
  }

  const filePath = event?.tool_input?.file_path;
  if (typeof filePath !== "string" || filePath.length === 0) process.exit(0);

  const projectDir = process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd();
  if (!isInScope(projectDir, filePath)) process.exit(0);

  const result = spawnSync("npm", ["exec", "-w", "web", "--", "tsc", "--noEmit"], {
    cwd: projectDir,
    encoding: "utf8",
    timeout: TSC_TIMEOUT_MS,
    // npm is npm.cmd on Windows and needs a shell to resolve.
    shell: isWindows,
    windowsHide: true,
  });

  if (result.error) {
    const reason =
      result.error.code === "ETIMEDOUT"
        ? `tsc timed out after ${TSC_TIMEOUT_MS / 1000}s`
        : result.error.message;
    fail(1, `Infrastructure error: could not run TypeScript check (${reason}).`);
  }
  if (result.signal) {
    fail(1, `Infrastructure error: TypeScript check was killed by signal ${result.signal}.`);
  }

  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();

  if (result.status === 0) {
    process.stdout.write(`${TAG} TypeScript check PASSED after editing ${filePath}\n`);
    process.exit(0);
  }

  // tsc prints diagnostics as "error TS1234"; anything else means npm/tsc itself failed.
  if (/error TS\d+/.test(output)) {
    fail(
      2,
      `TypeScript check FAILED after editing ${filePath}.\n` +
        `Command: npm exec -w web -- tsc --noEmit\n\n${output}`
    );
  }

  fail(1, `Infrastructure error: tsc exited with code ${result.status}.\n${output}`);
}

main().catch((err) => fail(1, `Infrastructure error: ${err?.stack ?? err}`));
