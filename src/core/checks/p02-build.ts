import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileExists, resolveHardhatInvocation, runCommand, runHardhat, walkFiles } from "../runner.js";
import type { CheckDetail, PillarResult, ProjectContext, RunOptions, ScopeData } from "../types.js";

function countCompilerWarnings(output: string): number {
  const matches = output.match(/Warning\s*\(\d+\):|Compiler warning/gi);
  return matches ? matches.length : 0;
}

async function checkPinnedCompilerAndPragmas(
  ctx: ProjectContext,
  scope: ScopeData
): Promise<CheckDetail> {
  let configPinned = false;
  const details: string[] = [];

  if (ctx.hasFoundry) {
    try {
      const toml = await readFile(path.join(ctx.rootDir, "foundry.toml"), "utf8");
      if (/^\s*solc(?:_version)?\s*=\s*["']\d+\.\d+\.\d+["']/m.test(toml)) {
        configPinned = true;
      } else {
        details.push("foundry.toml is missing a pinned `solc_version = \"0.8.x\"` setting");
      }
    } catch {
      details.push("Unable to read foundry.toml");
    }
  }

  if (ctx.hasHardhat) {
    for (const cfg of [
      "hardhat.config.ts",
      "hardhat.config.js",
      "hardhat.config.cjs",
      "hardhat.config.mjs",
    ]) {
      const abs = path.join(ctx.rootDir, cfg);
      if (await fileExists(abs)) {
        const content = await readFile(abs, "utf8");
        if (/solidity\s*:\s*["']\d+\.\d+\.\d+["']|version\s*:\s*["']\d+\.\d+\.\d+["']/.test(content)) {
          configPinned = true;
        } else {
          details.push(`${cfg} does not declare an exact Solidity compiler version`);
        }
        break;
      }
    }
  }

  // Check pragmas in P01 in-scope files (or fallback to src/ / contracts/)
  let solFiles = scope.existingInScopeFiles;
  if (solFiles.length === 0) {
    const all = await walkFiles(ctx.rootDir);
    solFiles = all.filter(
      (f) => (f.startsWith("src/") || f.startsWith("contracts/")) && f.endsWith(".sol")
    );
  }

  const floatingFiles: string[] = [];
  for (const rel of solFiles) {
    try {
      const code = await readFile(path.join(ctx.rootDir, rel), "utf8");
      const pragmaMatch = code.match(/pragma\s+solidity\s+([^;]+);/);
      if (pragmaMatch?.[1]) {
        const expr = pragmaMatch[1].trim();
        if (/[~^><=*]/.test(expr)) {
          floatingFiles.push(`${rel} (${expr})`);
        }
      }
    } catch {
      // skip unreadable
    }
  }

  if (floatingFiles.length > 0) {
    details.push(`Floating pragmas found: ${floatingFiles.join(", ")}`);
  }

  if (configPinned && floatingFiles.length === 0) {
    return {
      id: "P02.compiler",
      label: "Pinned compiler & locked pragmas",
      status: "PASS",
      score: 4,
      maxScore: 4,
      summary: "Compiler version pinned and all in-scope pragmas locked",
    };
  }
  if (configPinned || floatingFiles.length === 0) {
    return {
      id: "P02.compiler",
      label: "Pinned compiler & locked pragmas",
      status: "WARN",
      score: 2,
      maxScore: 4,
      summary: details.join("; "),
      details,
    };
  }
  return {
    id: "P02.compiler",
    label: "Pinned compiler & locked pragmas",
    status: "FAIL",
    score: 0,
    maxScore: 4,
    summary: details.join("; "),
    details,
  };
}

async function checkDependencyAndToolchainLocks(ctx: ProjectContext): Promise<CheckDetail> {
  const missing: string[] = [];
  let depLocked = false;
  let foundryPinned = !ctx.hasFoundry;

  if (ctx.hasFoundry) {
    const hasFoundryLock = await fileExists(path.join(ctx.rootDir, "foundry.lock"));
    const hasGitmodules = await fileExists(path.join(ctx.rootDir, ".gitmodules"));
    const hasPkgLock =
      (await fileExists(path.join(ctx.rootDir, "package-lock.json"))) ||
      (await fileExists(path.join(ctx.rootDir, "pnpm-lock.yaml"))) ||
      (await fileExists(path.join(ctx.rootDir, "yarn.lock")));

    if (hasFoundryLock || hasGitmodules || hasPkgLock) {
      depLocked = true;
    } else {
      missing.push("No foundry.lock, .gitmodules, or npm/pnpm/yarn lockfile found");
    }

    // Check Foundry toolchain version pin
    if (await fileExists(path.join(ctx.rootDir, ".foundry-version"))) {
      foundryPinned = true;
    } else {
      const workflows = (await walkFiles(ctx.rootDir, ".github/workflows")).filter((f) =>
        /\.ya?ml$/i.test(f)
      );
      for (const wf of workflows) {
        const content = await readFile(path.join(ctx.rootDir, wf), "utf8");
        if (/foundry-toolchain[\s\S]{0,160}version\s*:/i.test(content)) {
          foundryPinned = true;
          break;
        }
      }
      if (!foundryPinned) {
        try {
          const toml = await readFile(path.join(ctx.rootDir, "foundry.toml"), "utf8");
          if (/^\s*foundry_version\s*=/m.test(toml)) foundryPinned = true;
        } catch {
          // ignore
        }
      }
    }
    if (!foundryPinned) {
      missing.push("Foundry toolchain version not pinned (.foundry-version or CI version pin)");
    }
  }

  if (ctx.hasHardhat) {
    const hasJsLock =
      (await fileExists(path.join(ctx.rootDir, "package-lock.json"))) ||
      (await fileExists(path.join(ctx.rootDir, "pnpm-lock.yaml"))) ||
      (await fileExists(path.join(ctx.rootDir, "yarn.lock")));
    if (hasJsLock) depLocked = true;
    else missing.push("No package-lock.json, pnpm-lock.yaml, or yarn.lock found");
  }

  if (depLocked && foundryPinned) {
    return {
      id: "P02.locks",
      label: "Dependency & toolchain locks",
      status: "PASS",
      score: 3,
      maxScore: 3,
      summary: "Dependencies and toolchain versions are locked",
    };
  }
  if (depLocked || foundryPinned) {
    return {
      id: "P02.locks",
      label: "Dependency & toolchain locks",
      status: "WARN",
      score: 1,
      maxScore: 3,
      summary: missing.join("; "),
      details: missing,
    };
  }
  return {
    id: "P02.locks",
    label: "Dependency & toolchain locks",
    status: "FAIL",
    score: 0,
    maxScore: 3,
    summary: missing.join("; "),
    details: missing,
  };
}

async function checkEnvHygiene(rootDir: string): Promise<CheckDetail> {
  // Strictly NEVER read .env — only check .env.example exists and .gitignore covers .env
  const hasEnvExample = await fileExists(path.join(rootDir, ".env.example"));
  let envIgnored = false;
  const gitignorePath = path.join(rootDir, ".gitignore");
  if (await fileExists(gitignorePath)) {
    const gi = await readFile(gitignorePath, "utf8");
    envIgnored = /^\s*\.env(\b|\*|$)/m.test(gi);
  }

  if (hasEnvExample && envIgnored) {
    return {
      id: "P02.env",
      label: ".env.example & .gitignore hygiene",
      status: "PASS",
      score: 2,
      maxScore: 2,
      summary: ".env.example present and .env ignored by git",
    };
  }
  const issues: string[] = [];
  if (!hasEnvExample) issues.push(".env.example missing");
  if (!envIgnored) issues.push(".env is not listed in .gitignore");
  return {
    id: "P02.env",
    label: ".env.example & .gitignore hygiene",
    status: hasEnvExample || envIgnored ? "WARN" : "FAIL",
    score: hasEnvExample || envIgnored ? 1 : 0,
    maxScore: 2,
    summary: issues.join("; "),
    details: issues,
  };
}

export async function checkP02Build(
  ctx: ProjectContext,
  scope: ScopeData,
  opts: RunOptions
): Promise<PillarResult> {
  const checks: CheckDetail[] = [];

  // 1. Compilation check (6 pts)
  if (opts.fastOnly) {
    checks.push({
      id: "P02.compile",
      label: "Clean build",
      status: "SKIP",
      score: 0,
      maxScore: 6,
      summary: "Skipped in fast structure-only mode",
      skipReason: "fast structure-only mode",
    });
  } else if (ctx.hasFoundry) {
    if (!ctx.tools.forge) {
      checks.push({
        id: "P02.compile",
        label: "Clean build",
        status: "SKIP",
        score: 0,
        maxScore: 6,
        summary: "Build: 0/6 — skipped (forge not found in PATH)",
        skipReason: "forge not found in PATH",
      });
    } else {
      opts.onPhase?.("P02: Running `forge build --offline`...");
      const res = await runCommand(ctx.tools.forge, ["build", "--offline"], {
        cwd: ctx.rootDir,
        stream: opts.streamOutput && opts.verbose,
      });
      const warnings = countCompilerWarnings(res.combined);
      if (res.exitCode !== 0) {
        checks.push({
          id: "P02.compile",
          label: "Clean build",
          status: "FAIL",
          score: 0,
          maxScore: 6,
          summary: "forge build failed",
          details: res.stderr.split(/\r?\n/).filter(Boolean).slice(-10),
        });
      } else if (warnings > 0) {
        checks.push({
          id: "P02.compile",
          label: "Clean build",
          status: "WARN",
          score: 4,
          maxScore: 6,
          summary: `forge build passed with ${warnings} compiler warning(s)`,
        });
      } else {
        checks.push({
          id: "P02.compile",
          label: "Clean build",
          status: "PASS",
          score: 6,
          maxScore: 6,
          summary: "forge build passed with 0 errors and 0 warnings",
        });
      }
    }
  } else if (ctx.hasHardhat) {
    const res = resolveHardhatInvocation(ctx, ["compile"])
      ? (opts.onPhase?.("P02: Running Hardhat compile..."),
        await runHardhat(ctx, ["compile"], {
          cwd: ctx.rootDir,
          stream: opts.streamOutput && opts.verbose,
        }))
      : null;
    if (!res) {
      checks.push({
        id: "P02.compile",
        label: "Clean build",
        status: "SKIP",
        score: 0,
        maxScore: 6,
        summary: "Build: 0/6 — skipped (Hardhat CLI / npx not found; run npm install first)",
        skipReason: "Hardhat CLI / npx not found",
      });
    } else {
      const warnings = countCompilerWarnings(res.combined);
      if (res.exitCode !== 0) {
        checks.push({
          id: "P02.compile",
          label: "Clean build",
          status: "FAIL",
          score: 0,
          maxScore: 6,
          summary: "npx hardhat compile failed",
          details: res.combined.split(/\r?\n/).filter(Boolean).slice(-10),
        });
      } else if (warnings > 0) {
        checks.push({
          id: "P02.compile",
          label: "Clean build",
          status: "WARN",
          score: 4,
          maxScore: 6,
          summary: `hardhat compile passed with ${warnings} warning(s)`,
        });
      } else {
        checks.push({
          id: "P02.compile",
          label: "Clean build",
          status: "PASS",
          score: 6,
          maxScore: 6,
          summary: "hardhat compile passed with 0 warnings",
        });
      }
    }
  } else {
    checks.push({
      id: "P02.compile",
      label: "Clean build",
      status: "FAIL",
      score: 0,
      maxScore: 6,
      summary: "Neither foundry.toml nor hardhat.config.* detected",
    });
  }

  checks.push(await checkPinnedCompilerAndPragmas(ctx, scope));
  checks.push(await checkDependencyAndToolchainLocks(ctx));
  checks.push(await checkEnvHygiene(ctx.rootDir));

  const score = checks.reduce((s, c) => s + c.score, 0);
  const maxScore = 15;
  const status: PillarResult["status"] = checks.some((c) => c.status === "FAIL")
    ? "FAIL"
    : checks.some((c) => c.status === "SKIP")
      ? "SKIP"
      : checks.some((c) => c.status === "WARN")
        ? "WARN"
        : "PASS";

  const summary =
    status === "PASS"
      ? "Reproducible build passing with locked compiler & dependencies"
      : checks.find((c) => c.status !== "PASS")?.summary ?? "Build or lock gaps found";

  return {
    id: "P02",
    name: "Build & Dependency Locks",
    status,
    score,
    maxScore,
    summary,
    checks,
  };
}
