import { spawn } from "node:child_process";
import { access, constants, readdir } from "node:fs/promises";
import path from "node:path";
import type { ProjectContext } from "./types.js";

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  combined: string;
  durationMs: number;
  timedOut: boolean;
  spawnError?: string;
}

export interface ExecOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  stream?: boolean;
  timeoutMs?: number;
  longRunningHintMs?: number;
  onLongRunningHint?: () => void;
}

const DEFAULT_IGNORE_DIRS = new Set([
  ".git",
  "node_modules",
  "out",
  "cache",
  "artifacts",
  "typechain-types",
  "dist",
  "dist-test",
  "coverage",
  "gambit_out",
]);

/**
 * Orders Windows PATHEXT candidates so native `.EXE` binaries are always preferred
 * over `.CMD`/`.BAT` wrapper scripts (avoiding Node CVE-2024-27980 EINVAL with shell: false).
 */
export function getSearchExtensions(
  platform: NodeJS.Platform = process.platform,
  pathExtEnv: string | undefined = process.env["PATHEXT"]
): string[] {
  if (platform !== "win32") return [""];
  const raw = (pathExtEnv ?? ".EXE;.CMD;.BAT;.COM")
    .split(";")
    .map((e) => e.trim())
    .filter(Boolean);
  const exeFirst = raw.filter((e) => e.toUpperCase() === ".EXE");
  const rest = raw.filter((e) => e.toUpperCase() !== ".EXE");
  return [...exeFirst, ...rest];
}

export function isWindowsBatchShim(binPath: string): boolean {
  return /\.(cmd|bat)$/i.test(binPath);
}

/**
 * Safely locates an executable on PATH without invoking a shell.
 */
export async function findBinary(name: string): Promise<string | null> {
  const pathEnv = process.env["PATH"] ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = getSearchExtensions();

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      try {
        await access(candidate, process.platform === "win32" ? constants.F_OK : constants.X_OK);
        return candidate;
      } catch {
        // continue searching
      }
    }
  }
  return null;
}

/**
 * Runs a command safely with `shell: false`, optional live terminal streaming,
 * buffered output capture, and optional perception-of-time long-running hints.
 */
export async function runCommand(
  bin: string,
  args: string[],
  options: ExecOptions
): Promise<ExecResult> {
  const start = Date.now();
  return new Promise<ExecResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    const child = spawn(bin, args, {
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : process.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (options.longRunningHintMs && options.onLongRunningHint) {
      const cb = options.onLongRunningHint;
      hintTimer = setTimeout(() => {
        cb();
      }, options.longRunningHintMs);
    }

    if (options.timeoutMs && options.timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
      }, options.timeoutMs);
    }

    const clearTimers = (): void => {
      if (hintTimer) clearTimeout(hintTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stdout += text;
      if (options.stream) {
        process.stdout.write(text);
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderr += text;
      if (options.stream) {
        process.stderr.write(text);
      }
    });

    child.on("error", (err: Error) => {
      clearTimers();
      resolve({
        exitCode: null,
        stdout,
        stderr,
        combined: `${stdout}\n${stderr}`.trim(),
        durationMs: Date.now() - start,
        timedOut,
        spawnError: err.message,
      });
    });

    child.on("close", (code: number | null) => {
      clearTimers();
      resolve({
        exitCode: code,
        stdout,
        stderr,
        combined: `${stdout}\n${stderr}`.trim(),
        durationMs: Date.now() - start,
        timedOut,
      });
    });
  });
}

/**
 * Resolves a safe `shell: false` invocation for Hardhat across macOS, Linux, and Windows:
 *  1) Prefer invoking `node` directly on the local `node_modules/hardhat` JS CLI entry
 *     (zero `.cmd` wrapper, works identically on all OSes).
 *  2) Fall back to `node <npx-cli.js> hardhat ...` when running on Windows where `npx.cmd`
 *     would otherwise throw EINVAL under `shell: false`.
 *  3) Fall back to POSIX `npx hardhat ...` on macOS/Linux.
 */
export function resolveHardhatInvocation(
  ctx: Pick<ProjectContext, "tools" | "platform">,
  hardhatArgs: string[],
  nodeExecPath: string = process.execPath
): { bin: string; args: string[] } | null {
  if (ctx.tools.hardhatCli) {
    return {
      bin: nodeExecPath,
      args: [ctx.tools.hardhatCli, ...hardhatArgs],
    };
  }
  if (ctx.tools.npxCliJs) {
    return {
      bin: nodeExecPath,
      args: [ctx.tools.npxCliJs, "hardhat", ...hardhatArgs],
    };
  }
  if (ctx.tools.npx && !(ctx.platform.isWindows && isWindowsBatchShim(ctx.tools.npx))) {
    return {
      bin: ctx.tools.npx,
      args: ["hardhat", ...hardhatArgs],
    };
  }
  return null;
}

export async function runHardhat(
  ctx: ProjectContext,
  hardhatArgs: string[],
  options: ExecOptions
): Promise<ExecResult | null> {
  const invocation = resolveHardhatInvocation(ctx, hardhatArgs);
  if (!invocation) return null;
  return runCommand(invocation.bin, invocation.args, options);
}

/**
 * Recursively collects relative file paths while strictly skipping `.git`,
 * `node_modules`, build caches, and any `.env` secret files.
 */
export async function walkFiles(
  rootDir: string,
  subDir = "",
  ignoreDirs: Set<string> = DEFAULT_IGNORE_DIRS
): Promise<string[]> {
  const results: string[] = [];
  const currentAbs = subDir ? path.join(rootDir, subDir) : rootDir;
  let entries;
  try {
    entries = await readdir(currentAbs, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    const name = entry.name;
    // Never inspect .env secret files (only .env.example is permitted)
    if (name === ".env" || (name.startsWith(".env.") && name !== ".env.example")) {
      continue;
    }
    // Never inspect prefreeze's own generated metadata/report files as protocol docs
    if (name === ".prefreeze-cache.json" || name === "prefreeze-output.md") {
      continue;
    }
    const rel = subDir ? path.posix.join(subDir, name) : name;
    if (entry.isDirectory()) {
      if (ignoreDirs.has(name)) continue;
      const nested = await walkFiles(rootDir, rel, ignoreDirs);
      results.push(...nested);
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

export async function fileExists(absPath: string): Promise<boolean> {
  try {
    await access(absPath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
