import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseLcovInScope } from "../lcov.js";
import { fileExists, resolveHardhatInvocation, runCommand, runHardhat, walkFiles } from "../runner.js";
import type { CheckDetail, PillarResult, ProjectContext, RunOptions, ScopeData } from "../types.js";

const ASSERTION_PATTERN =
  /\b(assertEq|assertGt|assertGe|assertLt|assertLe|assertTrue|assertFalse|assertApproxEq|assertNotEq|assert|expect|vm\.expectRevert|vm\.expectEmit|vm\.expectCall|revert)\b/;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
}

interface TestScanResult {
  testFileCount: number;
  testFnCount: number;
  hollow: string[];
}

async function scanTests(rootDir: string): Promise<TestScanResult> {
  const allFiles = await walkFiles(rootDir);
  const testFiles = allFiles.filter(
    (f) =>
      (f.startsWith("test/") || f.startsWith("tests/")) &&
      (/\.(t\.sol|test\.sol|spec\.ts|test\.ts|spec\.js|test\.js)$/i.test(f) || f.endsWith(".sol"))
  );

  const hollow: string[] = [];
  let testFnCount = 0;

  for (const rel of testFiles) {
    const raw = await readFile(path.join(rootDir, rel), "utf8");
    const content = stripComments(raw);
    if (rel.endsWith(".sol")) {
      const fnRegex = /function\s+(test[A-Za-z0-9_]*)\s*\([^)]*\)[^{]*\{/g;
      let match: RegExpExecArray | null;
      while ((match = fnRegex.exec(content)) !== null) {
        testFnCount += 1;
        const fnName = match[1] ?? "test";
        const bodyStart = match.index + match[0].length;
        let depth = 1;
        let i = bodyStart;
        while (i < content.length && depth > 0) {
          if (content[i] === "{") depth += 1;
          else if (content[i] === "}") depth -= 1;
          i += 1;
        }
        const body = content.slice(bodyStart, i - 1);
        if (!ASSERTION_PATTERN.test(body)) {
          hollow.push(`${rel}::${fnName}`);
        }
      }
    } else {
      const itRegex =
        /\bit\s*\(\s*["'`]([^"'`]+)["'`]\s*,\s*(?:async\s*)?(?:\([^)]*\)\s*=>|function\s*\([^)]*\))\s*\{/g;
      let match: RegExpExecArray | null;
      while ((match = itRegex.exec(content)) !== null) {
        testFnCount += 1;
        const testTitle = match[1] ?? "it";
        const bodyStart = match.index + match[0].length;
        let depth = 1;
        let i = bodyStart;
        while (i < content.length && depth > 0) {
          if (content[i] === "{") depth += 1;
          else if (content[i] === "}") depth -= 1;
          i += 1;
        }
        const body = content.slice(bodyStart, i - 1);
        if (!ASSERTION_PATTERN.test(body)) {
          hollow.push(`${rel}::"${testTitle}"`);
        }
      }
    }
  }

  return { testFileCount: testFiles.length, testFnCount, hollow };
}

export async function checkP03aTests(
  ctx: ProjectContext,
  scope: ScopeData,
  opts: RunOptions,
  tmpDir: string
): Promise<PillarResult> {
  const checks: CheckDetail[] = [];
  const scan = await scanTests(ctx.rootDir);
  const streamVerbose = opts.streamOutput && opts.verbose;

  // 1. Unit test execution (6 pts)
  if (opts.fastOnly) {
    checks.push({
      id: "P03a.unit",
      label: "Non-fork unit tests pass",
      status: "SKIP",
      score: 0,
      maxScore: 6,
      summary: "Skipped in fast structure-only mode",
      skipReason: "fast structure-only mode",
    });
  } else if (ctx.hasFoundry && ctx.tools.forge) {
    opts.onPhase?.("P03a: Running non-fork Foundry test suite...");
    const res = await runCommand(
      ctx.tools.forge,
      ["test", "--offline", "--no-match-test", "testFork|Fork"],
      { cwd: ctx.rootDir, stream: streamVerbose }
    );
    const hasPassingTests = /\b[1-9]\d*\s+passed\b/i.test(res.combined);
    const zeroTestsRan =
      /No tests to run|Ran 0 test suites/i.test(res.combined) ||
      (!hasPassingTests && (scan.testFnCount === 0 || /\b0 passed\b/i.test(res.combined)));

    if (res.exitCode === 0 && !zeroTestsRan) {
      checks.push({
        id: "P03a.unit",
        label: "Non-fork unit tests pass",
        status: "PASS",
        score: 6,
        maxScore: 6,
        summary: `forge test (non-fork) passed with 0 failures (${scan.testFnCount} test function(s) scanned)`,
      });
    } else if (res.exitCode === 0 && zeroTestsRan) {
      checks.push({
        id: "P03a.unit",
        label: "Non-fork unit tests pass",
        status: "FAIL",
        score: 0,
        maxScore: 6,
        summary: "No unit tests found (0 tests executed)",
      });
    } else {
      checks.push({
        id: "P03a.unit",
        label: "Non-fork unit tests pass",
        status: "FAIL",
        score: 0,
        maxScore: 6,
        summary: "forge test failed",
        details: (res?.combined ?? "").split(/\r?\n/).filter(Boolean).slice(-12),
      });
    }
  } else if (ctx.hasHardhat && resolveHardhatInvocation(ctx, ["test"])) {
    opts.onPhase?.("P03a: Running Hardhat test suite...");
    const res = await runHardhat(ctx, ["test"], {
      cwd: ctx.rootDir,
      stream: streamVerbose,
    });
    const combined = res?.combined ?? "";
    const hasPassingTests = /\b[1-9]\d*\s+passing\b/i.test(combined);
    const zeroTestsRan =
      !hasPassingTests && (scan.testFnCount === 0 || /\b0 passing\b/i.test(combined));

    if (res && res.exitCode === 0 && !zeroTestsRan) {
      checks.push({
        id: "P03a.unit",
        label: "Non-fork unit tests pass",
        status: "PASS",
        score: 6,
        maxScore: 6,
        summary: `npx hardhat test passed with 0 failures (${scan.testFnCount} test(s) scanned)`,
      });
    } else if (res && res.exitCode === 0 && zeroTestsRan) {
      checks.push({
        id: "P03a.unit",
        label: "Non-fork unit tests pass",
        status: "FAIL",
        score: 0,
        maxScore: 6,
        summary: "No unit tests found (0 tests executed)",
      });
    } else {
      checks.push({
        id: "P03a.unit",
        label: "Non-fork unit tests pass",
        status: "FAIL",
        score: 0,
        maxScore: 6,
        summary: "npx hardhat test failed",
        details: combined.split(/\r?\n/).filter(Boolean).slice(-12),
      });
    }
  } else {
    checks.push({
      id: "P03a.unit",
      label: "Non-fork unit tests pass",
      status: "SKIP",
      score: 0,
      maxScore: 6,
      summary: "Unit tests: 0/6 — skipped (no forge/npx test runner found)",
      skipReason: "test runner not found",
    });
  }

  // 2. In-scope line coverage >= minCoverage (default 85%) (7 pts)
  let inScopeZeroLinesHit = false;
  if (opts.fastOnly) {
    checks.push({
      id: "P03a.coverage",
      label: `In-scope line coverage (>=${opts.minCoverage}%)`,
      status: "SKIP",
      score: 0,
      maxScore: 7,
      summary: "Skipped in fast structure-only mode",
      skipReason: "fast structure-only mode",
    });
  } else if (ctx.hasFoundry && ctx.tools.forge) {
    const lcovOut = path.join(tmpDir, "lcov.info");
    opts.onPhase?.(`P03a: Measuring in-scope line coverage (>=${opts.minCoverage}%)...`);
    const covRes = await runCommand(
      ctx.tools.forge,
      [
        "coverage",
        "--offline",
        "--no-match-test",
        "testFork|Fork",
        "--report",
        "lcov",
        "--report-file",
        lcovOut,
      ],
      { cwd: ctx.rootDir, stream: streamVerbose }
    );

    if (covRes.exitCode !== 0 || !(await fileExists(lcovOut))) {
      checks.push({
        id: "P03a.coverage",
        label: `In-scope line coverage (>=${opts.minCoverage}%)`,
        status: "FAIL",
        score: 0,
        maxScore: 7,
        summary: "forge coverage failed to generate lcov.info",
        details: covRes.stderr.split(/\r?\n/).filter(Boolean).slice(-8),
      });
    } else {
      const lcovRaw = await readFile(lcovOut, "utf8");
      const summary = parseLcovInScope(lcovRaw, scope.existingInScopeFiles, ctx.rootDir);
      const fileBreakdown = summary.matchedFiles.map(
        (f) => `${f.file}: ${f.pct.toFixed(1)}% (${f.linesHit}/${f.linesFound})`
      );

      if (summary.totalLinesFound === 0) {
        checks.push({
          id: "P03a.coverage",
          label: `In-scope line coverage (>=${opts.minCoverage}%)`,
          status: "FAIL",
          score: 0,
          maxScore: 7,
          summary: "0 in-scope lines matched in lcov.info (check SCOPE.md paths)",
        });
      } else {
        if (summary.totalLinesHit === 0) {
          inScopeZeroLinesHit = true;
        }
        if (summary.linePct >= opts.minCoverage) {
          checks.push({
            id: "P03a.coverage",
            label: `In-scope line coverage (>=${opts.minCoverage}%)`,
            status: "PASS",
            score: 7,
            maxScore: 7,
            summary: `${summary.linePct.toFixed(1)}% in-scope lines (${summary.totalLinesHit}/${summary.totalLinesFound})`,
            details: fileBreakdown,
          });
        } else if (summary.linePct >= 70) {
          checks.push({
            id: "P03a.coverage",
            label: `In-scope line coverage (>=${opts.minCoverage}%)`,
            status: "WARN",
            score: 3,
            maxScore: 7,
            summary: `${summary.linePct.toFixed(1)}% in-scope lines (below ${opts.minCoverage}% target)`,
            details: fileBreakdown,
          });
        } else {
          checks.push({
            id: "P03a.coverage",
            label: `In-scope line coverage (>=${opts.minCoverage}%)`,
            status: "FAIL",
            score: 0,
            maxScore: 7,
            summary: `${summary.linePct.toFixed(1)}% in-scope lines (below 70% minimum)`,
            details: fileBreakdown,
          });
        }
      }
    }
  } else if (ctx.hasHardhat) {
    const existingLcov = path.join(ctx.rootDir, "coverage", "lcov.info");
    if (await fileExists(existingLcov)) {
      const lcovRaw = await readFile(existingLcov, "utf8");
      const summary = parseLcovInScope(lcovRaw, scope.existingInScopeFiles, ctx.rootDir);
      if (summary.totalLinesFound > 0 && summary.totalLinesHit === 0) {
        inScopeZeroLinesHit = true;
      }
      const status =
        summary.linePct >= opts.minCoverage ? "PASS" : summary.linePct >= 70 ? "WARN" : "FAIL";
      const score = status === "PASS" ? 7 : status === "WARN" ? 3 : 0;
      checks.push({
        id: "P03a.coverage",
        label: `In-scope line coverage (>=${opts.minCoverage}%)`,
        status,
        score,
        maxScore: 7,
        summary: `${summary.linePct.toFixed(1)}% in-scope lines from coverage/lcov.info`,
      });
    } else {
      checks.push({
        id: "P03a.coverage",
        label: `In-scope line coverage (>=${opts.minCoverage}%)`,
        status: "SKIP",
        score: 0,
        maxScore: 7,
        summary: "Coverage: 0/7 — skipped (run `npx hardhat coverage` to generate coverage/lcov.info)",
        skipReason: "coverage/lcov.info not found",
      });
    }
  } else {
    checks.push({
      id: "P03a.coverage",
      label: `In-scope line coverage (>=${opts.minCoverage}%)`,
      status: "SKIP",
      score: 0,
      maxScore: 7,
      summary: "Coverage: 0/7 — skipped (no supported test framework)",
      skipReason: "no supported test framework",
    });
  }

  // If tests only touched out-of-scope contracts (e.g. leftover Counter.t.sol) and executed 0 in-scope lines,
  // do not award passing unit-test credit.
  if (inScopeZeroLinesHit) {
    const unitChk = checks.find((c) => c.id === "P03a.unit");
    if (unitChk && unitChk.status === "PASS") {
      unitChk.status = "FAIL";
      unitChk.score = 0;
      unitChk.summary = "Tests executed 0 lines of in-scope contracts (only out-of-scope tests ran)";
    }
  }

  // 3. Anti-hollow-test scan (2 pts)
  if (scan.testFnCount === 0) {
    checks.push({
      id: "P03a.hollow",
      label: "No hollow tests (missing assertions)",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary: "No test functions found to verify assertions",
    });
  } else if (inScopeZeroLinesHit) {
    checks.push({
      id: "P03a.hollow",
      label: "No hollow tests (missing assertions)",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary: "No assertions exercised any in-scope contract lines (0.0% coverage)",
    });
  } else if (scan.hollow.length === 0) {
    checks.push({
      id: "P03a.hollow",
      label: "No hollow tests (missing assertions)",
      status: "PASS",
      score: 2,
      maxScore: 2,
      summary: `All ${scan.testFnCount} scanned test function(s) contain explicit assertions or revert checks`,
    });
  } else {
    checks.push({
      id: "P03a.hollow",
      label: "No hollow tests (missing assertions)",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary: `${scan.hollow.length} test(s) appear to have zero assertions`,
      details: scan.hollow.slice(0, 15),
    });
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
      ? checks.find((c) => c.id === "P03a.coverage")?.summary ?? "Unit tests & coverage passing"
      : checks.find((c) => c.status !== "PASS")?.summary ?? "Test or coverage gaps found";

  return {
    id: "P03a",
    name: `Unit Tests & Coverage (${opts.minCoverage}%)`,
    status,
    score,
    maxScore,
    summary,
    checks,
  };
}
