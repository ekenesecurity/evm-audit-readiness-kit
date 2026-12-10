import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileExists, runCommand, walkFiles } from "../runner.js";
import type { CheckDetail, PillarResult, ProjectContext, RunOptions, ScopeData } from "../types.js";

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
}

interface FuzzConfig {
  fuzzRuns: number;
  invariantRuns: number;
}

async function readFoundryFuzzConfig(rootDir: string): Promise<FuzzConfig> {
  const result: FuzzConfig = { fuzzRuns: 256, invariantRuns: 256 };
  const tomlPath = path.join(rootDir, "foundry.toml");
  if (!(await fileExists(tomlPath))) return result;

  try {
    const content = await readFile(tomlPath, "utf8");
    const fuzzBlock = content.match(/\[fuzz\]([\s\S]*?)(?=\n\[|$)/);
    if (fuzzBlock?.[1]) {
      const m = fuzzBlock[1].match(/^\s*runs\s*=\s*(\d+)/m);
      if (m?.[1]) result.fuzzRuns = Number.parseInt(m[1], 10);
    }
    const invBlock = content.match(/\[invariant\]([\s\S]*?)(?=\n\[|$)/);
    if (invBlock?.[1]) {
      const m = invBlock[1].match(/^\s*runs\s*=\s*(\d+)/m);
      if (m?.[1]) result.invariantRuns = Number.parseInt(m[1], 10);
    }
  } catch {
    // ignore parse errors
  }
  return result;
}

async function detectFuzzAndInvariants(rootDir: string): Promise<{
  hasAnyTests: boolean;
  hasFuzz: boolean;
  hasInvariants: boolean;
  fuzzFiles: string[];
  invariantFiles: string[];
}> {
  const allFiles = await walkFiles(rootDir);
  const testFiles = allFiles.filter(
    (f) =>
      (f.startsWith("test/") || f.startsWith("tests/")) &&
      (/\.(t\.sol|test\.sol|spec\.ts|test\.ts|spec\.js|test\.js)$/i.test(f) || f.endsWith(".sol"))
  );

  const fuzzFiles: string[] = [];
  const invariantFiles: string[] = [];
  let hasAnyTests = false;

  for (const rel of testFiles) {
    const raw = await readFile(path.join(rootDir, rel), "utf8");
    const content = stripComments(raw);
    if (rel.endsWith(".sol")) {
      if (/function\s+(?:test|invariant)[A-Za-z0-9_]*\s*\(/.test(content)) {
        hasAnyTests = true;
      }
      if (/function\s+testFuzz_[A-Za-z0-9_]*\s*\([^)]+\)/.test(content)) {
        fuzzFiles.push(rel);
      }
      if (
        /function\s+invariant_[A-Za-z0-9_]*\s*\(/.test(content) ||
        /\bStdInvariant\b/.test(content) ||
        /\btargetContract\s*\(/.test(content)
      ) {
        invariantFiles.push(rel);
      }
    } else if (/\bit\s*\(\s*["'`]/.test(content)) {
      hasAnyTests = true;
    }
  }

  const hasMedusa = await fileExists(path.join(rootDir, "medusa.json"));
  const hasEchidna =
    (await fileExists(path.join(rootDir, "echidna.yaml"))) ||
    (await fileExists(path.join(rootDir, "echidna.yml")));

  return {
    hasAnyTests,
    hasFuzz: fuzzFiles.length > 0,
    hasInvariants: invariantFiles.length > 0 || hasMedusa || hasEchidna,
    fuzzFiles,
    invariantFiles,
  };
}

interface GambitResultEntry {
  id: string;
  name: string;
  original: string;
  diff?: string;
}

async function runGambitMutation(
  ctx: ProjectContext,
  opts: RunOptions,
  tmpDir: string
): Promise<CheckDetail> {
  const gambitBin = ctx.tools.gambit;
  const forgeBin = ctx.tools.forge;
  if (!gambitBin || !forgeBin) {
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "SKIP",
      score: 0,
      maxScore: 8,
      summary: "Mutation: 0/8 — skipped (gambit or forge not found in PATH)",
      skipReason: "gambit or forge not found in PATH",
    };
  }

  const sandboxRepo = path.join(tmpDir, "gambit-workspace");
  const gambitOut = path.join(tmpDir, "gambit-out");
  await mkdir(sandboxRepo, { recursive: true });
  await cp(ctx.rootDir, sandboxRepo, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return (
        base !== ".git" &&
        base !== ".env" &&
        !(base.startsWith(".env.") && base !== ".env.example") &&
        base !== "gambit_out"
      );
    },
  });

  opts.onPhase?.(
    "P03b: Running Gambit mutation testing (streaming progress so you can track execution)..."
  );

  const genRes = await runCommand(
    gambitBin,
    ["mutate", "--json", path.join(sandboxRepo, "gambit_conf.json"), "--outdir", gambitOut],
    { cwd: sandboxRepo, stream: opts.streamOutput }
  );

  if (genRes.exitCode !== 0) {
    await rm(sandboxRepo, { recursive: true, force: true });
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "FAIL",
      score: 0,
      maxScore: 8,
      summary: "gambit mutate failed to generate mutants",
      details: genRes.combined.split(/\r?\n/).filter(Boolean).slice(-10),
    };
  }

  const resultsPath = path.join(gambitOut, "gambit_results.json");
  if (!(await fileExists(resultsPath))) {
    await rm(sandboxRepo, { recursive: true, force: true });
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "FAIL",
      score: 0,
      maxScore: 8,
      summary: "gambit_results.json not produced",
    };
  }

  const entries = JSON.parse(await readFile(resultsPath, "utf8")) as GambitResultEntry[];
  if (!Array.isArray(entries) || entries.length === 0) {
    await rm(sandboxRepo, { recursive: true, force: true });
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "FAIL",
      score: 0,
      maxScore: 8,
      summary: "Gambit generated 0 mutants (check gambit_conf.json targets)",
    };
  }

  let killed = 0;
  let survived = 0;
  const survivedList: string[] = [];

  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx];
    if (!entry) continue;
    const targetAbs = path.resolve(sandboxRepo, entry.original);
    const mutantAbs = path.resolve(gambitOut, entry.name);
    if (!(await fileExists(targetAbs)) || !(await fileExists(mutantAbs))) continue;

    const originalCode = await readFile(targetAbs, "utf8");
    const mutantCode = await readFile(mutantAbs, "utf8");
    try {
      await writeFile(targetAbs, mutantCode, "utf8");
      const testRes = await runCommand(
        forgeBin,
        ["test", "--offline", "--no-match-test", "testFork|Fork", "--fail-fast"],
        { cwd: sandboxRepo, stream: false }
      );
      const isKilled = testRes.exitCode !== 0;
      if (isKilled) killed += 1;
      else {
        survived += 1;
        survivedList.push(`Mutant #${entry.id} (${entry.original})`);
      }
      if (opts.streamOutput) {
        process.stdout.write(
          `  [Mutant ${idx + 1}/${entries.length}] ${isKilled ? "KILLED" : "SURVIVED"} — ${entry.original} (#${entry.id})\n`
        );
      }
    } finally {
      await writeFile(targetAbs, originalCode, "utf8");
    }
  }

  await rm(sandboxRepo, { recursive: true, force: true });

  const total = killed + survived;
  if (total === 0) {
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "FAIL",
      score: 0,
      maxScore: 8,
      summary: "Gambit evaluated 0 mutants (check gambit_conf.json target paths)",
    };
  }

  const killRate = Math.round((killed / total) * 1000) / 10;
  if (killRate >= 80) {
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "PASS",
      score: 8,
      maxScore: 8,
      summary: `Gambit mutation kill rate ${killRate}% (${killed}/${total} killed)`,
      details: survivedList.slice(0, 10),
    };
  }
  return {
    id: "P03b.mutation",
    label: "Mutation testing",
    status: killRate >= 60 ? "WARN" : "FAIL",
    score: killRate >= 60 ? 4 : 0,
    maxScore: 8,
    summary: `Gambit mutation kill rate ${killRate}% (${killed}/${total} killed, ${survived} survived)`,
    details: survivedList.slice(0, 10),
  };
}

async function runSlitherMutate(
  ctx: ProjectContext,
  scope: ScopeData,
  opts: RunOptions
): Promise<CheckDetail> {
  const bin = ctx.tools.slitherMutate;
  if (!bin) {
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "SKIP",
      score: 0,
      maxScore: 8,
      summary: "Mutation: 0/8 — skipped (neither slither-mutate nor gambit found in PATH)",
      skipReason: "neither slither-mutate nor gambit found in PATH",
    };
  }

  const targets =
    scope.existingInScopeFiles.length > 0
      ? scope.existingInScopeFiles
      : [ctx.hasFoundry ? "src" : "contracts"];
  const testCmd = ctx.hasFoundry
    ? "forge test --offline --no-match-test testFork|Fork"
    : "npx hardhat test";

  let totalCaught = 0;
  let totalUncaught = 0;
  const targetFailures: string[] = [];

  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    if (!target) continue;
    opts.onPhase?.(
      `P03b: Running slither-mutate [${i + 1}/${targets.length}] on ${target} (live output streamed)...`
    );

    // Long-running mutation test: always stream when streamOutput is enabled
    const res = await runCommand(bin, [target, "--test-cmd", testCmd], {
      cwd: ctx.rootDir,
      stream: opts.streamOutput,
    });

    const uncaughtMatches = res.combined.match(/\bUNCAUGHT\b/g) ?? [];
    const caughtMatches = res.combined.match(/\bCAUGHT\b/g) ?? [];
    totalCaught += caughtMatches.length;
    totalUncaught += uncaughtMatches.length;

    if (res.exitCode !== 0 && uncaughtMatches.length + caughtMatches.length === 0) {
      targetFailures.push(`${target}: slither-mutate exited with code ${res.exitCode ?? "unknown"}`);
    }
  }

  const total = totalCaught + totalUncaught;
  if (total === 0) {
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "FAIL",
      score: 0,
      maxScore: 8,
      summary:
        targetFailures.length > 0
          ? "slither-mutate failed to execute"
          : "slither-mutate evaluated 0 mutants (ensure unit tests exist and pass before mutation testing)",
      details: targetFailures.length > 0 ? targetFailures : undefined,
    };
  }

  const killRate = Math.round((totalCaught / total) * 1000) / 10;
  if (killRate >= 80) {
    return {
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "PASS",
      score: 8,
      maxScore: 8,
      summary: `slither-mutate kill rate ${killRate}% (${totalCaught}/${total} caught across ${targets.length} target(s))`,
    };
  }
  return {
    id: "P03b.mutation",
    label: "Mutation testing",
    status: killRate >= 60 ? "WARN" : "FAIL",
    score: killRate >= 60 ? 4 : 0,
    maxScore: 8,
    summary: `slither-mutate kill rate ${killRate}% (${totalUncaught} uncaught mutants across ${targets.length} target(s))`,
    details: targetFailures.length > 0 ? targetFailures : undefined,
  };
}

export async function checkP03bFuzzAndMutation(
  ctx: ProjectContext,
  scope: ScopeData,
  opts: RunOptions,
  tmpDir: string
): Promise<PillarResult> {
  const checks: CheckDetail[] = [];

  // 1. Fuzz & Stateful Invariant detection + execution (7 pts)
  const detected = await detectFuzzAndInvariants(ctx.rootDir);
  if (!detected.hasFuzz && !detected.hasInvariants) {
    checks.push({
      id: "P03b.fuzz",
      label: "Fuzz & stateful invariant tests",
      status: "FAIL",
      score: 0,
      maxScore: 7,
      summary: "No stateless fuzz (testFuzz_*) or stateful invariant (invariant_*) tests found",
    });
  } else if (opts.fastOnly || !ctx.hasFoundry || !ctx.tools.forge) {
    const partial = detected.hasFuzz && detected.hasInvariants ? 7 : 3;
    checks.push({
      id: "P03b.fuzz",
      label: "Fuzz & stateful invariant tests",
      status: opts.fastOnly ? "SKIP" : partial === 7 ? "PASS" : "WARN",
      score: opts.fastOnly ? 0 : partial,
      maxScore: 7,
      summary: opts.fastOnly
        ? `Detected fuzz=${detected.hasFuzz}, invariants=${detected.hasInvariants} (execution skipped in fast mode)`
        : `Detected fuzz=${detected.hasFuzz}, invariants=${detected.hasInvariants}`,
      skipReason: opts.fastOnly ? "fast structure-only mode" : undefined,
    });
  } else {
    const cfg = await readFoundryFuzzConfig(ctx.rootDir);
    opts.onPhase?.(
      `P03b: Running fuzz & invariant tests (foundry.toml: fuzz.runs=${cfg.fuzzRuns}, invariant.runs=${cfg.invariantRuns})...`
    );
    if ((cfg.fuzzRuns >= 1000 || cfg.invariantRuns >= 1000) && opts.streamOutput) {
      process.stdout.write(
        `  Tip: High fuzz/invariant run counts detected in foundry.toml. If this takes too long, lower [fuzz]/[invariant] runs temporarily for a quicker readiness check.\n`
      );
    }

    // Long-running fuzz/invariant tests: always stream live output when streamOutput is enabled
    const res = await runCommand(
      ctx.tools.forge,
      ["test", "--offline", "--match-test", "^(testFuzz_|invariant_)"],
      {
        cwd: ctx.rootDir,
        stream: opts.streamOutput,
        longRunningHintMs: 45_000,
        onLongRunningHint: () => {
          if (opts.streamOutput) {
            process.stdout.write(
              `\n  [Still running] Fuzz/invariant runtime is controlled by foundry.toml ([fuzz]/[invariant] runs). Reduce runs there if you want faster local checks.\n`
            );
          }
        },
      }
    );

    const hasPassingTests = /\b[1-9]\d*\s+passed\b/i.test(res.combined);
    const zeroTestsRan =
      /No tests to run|Ran 0 test suites/i.test(res.combined) ||
      (!hasPassingTests && /\b0 passed\b/i.test(res.combined));

    if (res.exitCode !== 0) {
      checks.push({
        id: "P03b.fuzz",
        label: "Fuzz & stateful invariant tests",
        status: "FAIL",
        score: 0,
        maxScore: 7,
        summary: "Fuzz or invariant tests failed",
        details: res.combined.split(/\r?\n/).filter(Boolean).slice(-12),
      });
    } else if (zeroTestsRan) {
      checks.push({
        id: "P03b.fuzz",
        label: "Fuzz & stateful invariant tests",
        status: "FAIL",
        score: 0,
        maxScore: 7,
        summary: "0 fuzz or invariant tests executed",
      });
    } else if (detected.hasFuzz && detected.hasInvariants) {
      checks.push({
        id: "P03b.fuzz",
        label: "Fuzz & stateful invariant tests",
        status: "PASS",
        score: 7,
        maxScore: 7,
        summary: "Both stateless fuzz and stateful invariant suites passed",
      });
    } else {
      const missingKind = detected.hasFuzz
        ? "stateful invariant tests (`invariant_*` / `StdInvariant`)"
        : "stateless fuzz tests (`testFuzz_*`)";
      checks.push({
        id: "P03b.fuzz",
        label: "Fuzz & stateful invariant tests",
        status: "WARN",
        score: 3,
        maxScore: 7,
        summary: `Partial: missing ${missingKind}`,
      });
    }
  }

  // 2. Mutation testing (8 pts)
  if (opts.fastOnly) {
    checks.push({
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "SKIP",
      score: 0,
      maxScore: 8,
      summary: "Skipped in fast structure-only mode",
      skipReason: "fast structure-only mode",
    });
  } else if (!detected.hasAnyTests) {
    checks.push({
      id: "P03b.mutation",
      label: "Mutation testing",
      status: "FAIL",
      score: 0,
      maxScore: 8,
      summary: "No test functions found — mutation testing requires a passing test suite",
    });
  } else {
    const gambitSkipped = opts.skippedTools.has("gambit");
    const slitherMutateSkipped =
      opts.skippedTools.has("slither-mutate") || opts.skippedTools.has("slither");

    if (ctx.hasGambitConf && ctx.tools.gambit && !gambitSkipped) {
      checks.push(await runGambitMutation(ctx, opts, tmpDir));
    } else if (ctx.tools.slitherMutate && !slitherMutateSkipped) {
      checks.push(await runSlitherMutate(ctx, scope, opts));
    } else {
      const reason =
        gambitSkipped || slitherMutateSkipped
          ? "skipped at user request in Phase 0"
          : "neither slither-mutate nor gambit found in PATH";
      checks.push({
        id: "P03b.mutation",
        label: "Mutation testing",
        status: "SKIP",
        score: 0,
        maxScore: 8,
        summary: `Mutation: 0/8 — skipped (${reason})`,
        skipReason: reason,
      });
    }
  }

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
      ? "Fuzzing, stateful invariants, and mutation checks passed"
      : checks.find((c) => c.status !== "PASS")?.summary ?? "Fuzz/mutation gaps found";

  return {
    id: "P03b",
    name: "Fuzz, Invariants & Mutation",
    status,
    score,
    maxScore,
    summary,
    checks,
  };
}
