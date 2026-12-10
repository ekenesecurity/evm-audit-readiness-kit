import { createInterface } from "node:readline/promises";
import { detectTools } from "../core/detector.js";
import { runCommand } from "../core/runner.js";
import type { PlatformInfo, ProjectContext } from "../core/types.js";

export interface PreflightOutcome {
  ctx: ProjectContext;
  skippedTools: Set<string>;
  forkUrl?: string;
}

interface MissingToolItem {
  id: "slither" | "gambit" | "lintspec";
  label: string;
  pointsImpact: string;
  installHint: string;
}

export function getSlitherInstallHint(platform: PlatformInfo): string {
  if (platform.isMacOS) return "uv tool install slither-analyzer  (or: brew install slither-analyzer)";
  if (platform.isWindows) return "uv tool install slither-analyzer  (or: pipx install slither-analyzer; WSL2 recommended)";
  return "uv tool install slither-analyzer  (or: pipx install slither-analyzer)";
}

export function getLintspecInstallHint(platform: PlatformInfo): string {
  if (platform.isWindows) return "cargo install lintspec  (requires Rust via rustup.rs)";
  return "cargo binstall lintspec  (or: cargo install lintspec)";
}

async function tryInstallTool(
  tool: MissingToolItem["id"],
  ctx: ProjectContext
): Promise<boolean> {
  const { platform, tools } = ctx;

  if (tool === "slither") {
    // 1. Cross-platform first choice: uv or pipx (avoids PEP 668 externally-managed-environment issues)
    if (tools.uv) {
      process.stdout.write("  Running: uv tool install slither-analyzer\n");
      const r = await runCommand(tools.uv, ["tool", "install", "slither-analyzer"], {
        cwd: ctx.rootDir,
        stream: true,
      });
      if (r.exitCode === 0) return true;
    }
    if (tools.pipx) {
      process.stdout.write("  Running: pipx install slither-analyzer\n");
      const r = await runCommand(tools.pipx, ["install", "slither-analyzer"], {
        cwd: ctx.rootDir,
        stream: true,
      });
      if (r.exitCode === 0) return true;
    }

    // 2. macOS: prefer Homebrew before system python3 pip
    if (platform.isMacOS && tools.brew) {
      process.stdout.write("  Running: brew install slither-analyzer\n");
      const r = await runCommand(tools.brew, ["install", "slither-analyzer"], {
        cwd: ctx.rootDir,
        stream: true,
      });
      if (r.exitCode === 0) return true;
    }

    // 3. Windows: check python.exe and py.exe launcher (not just python3)
    if (platform.isWindows) {
      if (tools.python) {
        process.stdout.write("  Running: python -m pip install --user slither-analyzer\n");
        const r = await runCommand(
          tools.python,
          ["-m", "pip", "install", "--user", "slither-analyzer"],
          { cwd: ctx.rootDir, stream: true }
        );
        if (r.exitCode === 0) return true;
      }
      if (tools.pyLauncher) {
        process.stdout.write("  Running: py -3 -m pip install --user slither-analyzer\n");
        const r = await runCommand(
          tools.pyLauncher,
          ["-3", "-m", "pip", "install", "--user", "slither-analyzer"],
          { cwd: ctx.rootDir, stream: true }
        );
        if (r.exitCode === 0) return true;
      }
    }

    // 4. POSIX fallback: python3 -m pip
    if (tools.python3) {
      process.stdout.write("  Running: python3 -m pip install --user slither-analyzer\n");
      const r = await runCommand(
        tools.python3,
        ["-m", "pip", "install", "--user", "slither-analyzer"],
        { cwd: ctx.rootDir, stream: true }
      );
      if (r.exitCode === 0) return true;
    }

    process.stdout.write(
      `  Unable to auto-install slither on ${platform.label}. Install manually via: ${getSlitherInstallHint(platform)}\n`
    );
    return false;
  }

  if (tool === "lintspec") {
    if (tools.cargoBinstall) {
      process.stdout.write("  Running: cargo-binstall -y lintspec\n");
      const r = await runCommand(tools.cargoBinstall, ["-y", "lintspec"], {
        cwd: ctx.rootDir,
        stream: true,
      });
      if (r.exitCode === 0) return true;
    }
    if (tools.cargo) {
      process.stdout.write("  Running: cargo install lintspec\n");
      const r = await runCommand(tools.cargo, ["install", "lintspec"], {
        cwd: ctx.rootDir,
        stream: true,
      });
      if (r.exitCode === 0) return true;
    }
    process.stdout.write(
      `  Rust/Cargo not found on ${platform.label}. Install Rust via https://rustup.rs then run: ${getLintspecInstallHint(platform)}\n`
    );
    return false;
  }

  if (tool === "gambit") {
    if (tools.cargo) {
      process.stdout.write("  Running: cargo install --git https://github.com/Certora/gambit\n");
      const r = await runCommand(
        tools.cargo,
        ["install", "--git", "https://github.com/Certora/gambit"],
        { cwd: ctx.rootDir, stream: true }
      );
      if (r.exitCode === 0) return true;
    }
    process.stdout.write(
      `  Install Gambit from https://github.com/Certora/gambit/releases or via Cargo${platform.isWindows ? " (WSL2 recommended on Windows)" : ""}.\n`
    );
    return false;
  }

  return false;
}

export async function runPreflight(
  initialCtx: ProjectContext,
  opts: {
    ci: boolean;
    noInstall: boolean;
    fastOnly: boolean;
    forkUrl?: string;
    jsonOrMarkdown: boolean;
  }
): Promise<PreflightOutcome> {
  let ctx = initialCtx;
  const skippedTools = new Set<string>();
  let forkUrl = opts.forkUrl;

  if (opts.fastOnly) {
    return { ctx, skippedTools, forkUrl };
  }

  const interactive = !opts.ci && !opts.jsonOrMarkdown && Boolean(process.stdin.isTTY);

  // Build list of missing optional tools (NEVER offer to install retired Aderyn)
  const missing: MissingToolItem[] = [];
  if (!ctx.tools.slither) {
    missing.push({
      id: "slither",
      label: "slither (+ slither-mutate)",
      pointsImpact: "P04: 15 pts, P03b mutation: 8 pts",
      installHint: getSlitherInstallHint(ctx.platform),
    });
  }
  if (ctx.hasGambitConf && !ctx.tools.gambit) {
    missing.push({
      id: "gambit",
      label: "gambit (Certora mutator)",
      pointsImpact: "P03b mutation: 8 pts",
      installHint: "cargo install --git https://github.com/Certora/gambit",
    });
  }
  if (!ctx.tools.lintspec) {
    missing.push({
      id: "lintspec",
      label: "lintspec (NatSpec linter)",
      pointsImpact: "P05 NatSpec: 5 pts",
      installHint: getLintspecInstallHint(ctx.platform),
    });
  }

  if (!interactive) {
    for (const item of missing) {
      skippedTools.add(item.id);
    }
    return { ctx, skippedTools, forkUrl };
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (missing.length > 0 && !opts.noInstall) {
      process.stdout.write(`\nPhase 0: Pre-flight tool check (${ctx.platform.label})\n`);
      process.stdout.write("The following optional audit tools were not found in PATH:\n");
      for (const item of missing) {
        process.stdout.write(`  - ${item.label}  [${item.pointsImpact}]  (${item.installHint})\n`);
      }
      if (ctx.tools.aderyn) {
        process.stdout.write("  + Existing aderyn binary detected — will run alongside slither in P04.\n");
      }
      if (ctx.platform.isWindows) {
        process.stdout.write(
          "  Note: Native Windows detected. Hardhat runs directly via Node (no .cmd shell). For Slither/Gambit, WSL2 is recommended if path issues occur.\n"
        );
      }

      const answer = (
        await rl.question("\nInstall missing tools now? [y/N/select]: ")
      )
        .trim()
        .toLowerCase();

      if (answer === "y" || answer === "yes") {
        for (const item of missing) {
          const ok = await tryInstallTool(item.id, ctx);
          if (!ok) skippedTools.add(item.id);
        }
        ctx = { ...ctx, tools: await detectTools(ctx.rootDir) };
      } else if (answer === "s" || answer === "select") {
        for (const item of missing) {
          const perTool = (await rl.question(`  Install ${item.label}? [y/N]: `))
            .trim()
            .toLowerCase();
          if (perTool === "y" || perTool === "yes") {
            const ok = await tryInstallTool(item.id, ctx);
            if (!ok) skippedTools.add(item.id);
          } else {
            skippedTools.add(item.id);
          }
        }
        ctx = { ...ctx, tools: await detectTools(ctx.rootDir) };
      } else {
        for (const item of missing) {
          skippedTools.add(item.id);
        }
        process.stdout.write(
          "  Skipping missing tools (those checks will score 0 with explicit reasons in the final report).\n"
        );
      }
    } else if (opts.noInstall) {
      for (const item of missing) {
        skippedTools.add(item.id);
      }
    }

    // Prompt for RPC URL if fork tests exist and --fork-url wasn't passed (never reads .env!)
    if (ctx.hasForkTests && !forkUrl) {
      const entered = (
        await rl.question(
          "\nFork tests detected. Enter an RPC URL to run P07 fork verification (kept in memory only, never read from .env; press Enter to skip): "
        )
      ).trim();
      if (entered.length > 0) {
        forkUrl = entered;
      }
    }
  } finally {
    rl.close();
  }

  return { ctx, skippedTools, forkUrl };
}
