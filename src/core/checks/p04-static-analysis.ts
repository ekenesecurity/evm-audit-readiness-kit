import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileExists, runCommand } from "../runner.js";
import type { CheckDetail, PillarResult, ProjectContext, RunOptions, ScopeData } from "../types.js";

interface SlitherDetectorResult {
  check?: string;
  impact?: string;
  description?: string;
  elements?: Array<{
    source_mapping?: {
      filename_relative?: string;
      lines?: number[];
    };
  }>;
}

interface SlitherJsonOutput {
  results?: {
    detectors?: SlitherDetectorResult[];
  };
}

interface AderynIssue {
  title?: string;
  detector_name?: string;
  instances?: Array<{
    contract_path?: string;
    line_no?: number;
  }>;
}

interface AderynJsonOutput {
  high_issues?: { issues?: AderynIssue[] };
  medium_issues?: { issues?: AderynIssue[] };
}

function matchesScope(relPath: string | undefined, scopeSet: Set<string>): boolean {
  if (!relPath) return false;
  const norm = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (scopeSet.size === 0) {
    return (
      norm.endsWith(".sol") &&
      !norm.startsWith("lib/") &&
      !norm.startsWith("test/") &&
      !norm.startsWith("tests/") &&
      !norm.startsWith("node_modules/")
    );
  }
  if (scopeSet.has(norm)) return true;
  for (const s of scopeSet) {
    if (norm.endsWith(`/${s}`)) return true;
  }
  return false;
}

async function loadKnownIssuesText(
  rootDir: string,
  cachedKnownIssuesPath?: string | null
): Promise<string> {
  const candidates = [
    ...(cachedKnownIssuesPath ? [cachedKnownIssuesPath] : []),
    "audit-readiness/KNOWN_ISSUES.md",
    "KNOWN_ISSUES.md",
    "docs/KNOWN_ISSUES.md",
    "security/KNOWN_ISSUES.md",
  ];
  for (const candidate of candidates) {
    const abs = path.join(rootDir, candidate);
    if (await fileExists(abs)) {
      return (await readFile(abs, "utf8")).toLowerCase();
    }
  }
  return "";
}

async function hasInlineSlitherDisable(
  rootDir: string,
  relFile: string,
  line: number,
  detectorId: string
): Promise<boolean> {
  try {
    const content = await readFile(path.join(rootDir, relFile), "utf8");
    const lines = content.split(/\r?\n/);
    const start = Math.max(0, line - 3);
    const slice = lines.slice(start, line + 1).join("\n").toLowerCase();
    return slice.includes("slither-disable") && (slice.includes(detectorId.toLowerCase()) || slice.includes("all"));
  } catch {
    return false;
  }
}

export async function checkP04StaticAnalysis(
  ctx: ProjectContext,
  scope: ScopeData,
  opts: RunOptions,
  tmpDir: string,
  cachedKnownIssuesPath?: string | null
): Promise<PillarResult> {
  const advisoryNotes = [
    "Note: AI pre-screening and triage validity require manual/human review.",
  ];

  if (opts.fastOnly) {
    return {
      id: "P04",
      name: "Static Analysis",
      status: "SKIP",
      score: 0,
      maxScore: 15,
      summary: "Skipped in fast structure-only mode",
      checks: [
        {
          id: "P04.slither",
          label: "Slither (0 untriaged C/H/M)",
          status: "SKIP",
          score: 0,
          maxScore: 15,
          summary: "Skipped in fast structure-only mode",
          skipReason: "fast structure-only mode",
        },
      ],
      advisoryNotes,
    };
  }

  const slitherSkipped = opts.skippedTools.has("slither") || !ctx.tools.slither;
  if (slitherSkipped || !ctx.tools.slither) {
    const reason = opts.skippedTools.has("slither")
      ? "skipped at user request in Phase 0"
      : "slither not found in PATH";
    return {
      id: "P04",
      name: "Static Analysis",
      status: "SKIP",
      score: 0,
      maxScore: 15,
      summary: `Static analysis: 0/15 — skipped (${reason})`,
      checks: [
        {
          id: "P04.slither",
          label: "Slither (0 untriaged C/H/M)",
          status: "SKIP",
          score: 0,
          maxScore: 15,
          summary: `Static analysis: 0/15 — skipped (${reason})`,
          skipReason: reason,
        },
      ],
      advisoryNotes,
    };
  }

  const scopeSet = new Set(scope.existingInScopeFiles.map((f) => f.replace(/\\/g, "/")));
  const knownIssues = await loadKnownIssuesText(ctx.rootDir, cachedKnownIssuesPath);
  const untriagedFindings: string[] = [];
  let triagedCount = 0;

  // 1. Run Slither (primary static analyzer)
  const slitherJsonPath = path.join(tmpDir, "slither-report.json");
  opts.onPhase?.("P04: Running Slither static analysis...");
  const slitherFilter = ctx.platform.isWindows ? "(?:^|[\\\\/])(lib|test|tests|node_modules)[\\\\/]" : "lib/|test/|tests/|node_modules/";
  const slitherArgs = [".", "--json", slitherJsonPath, "--filter-paths", slitherFilter];
  const hasSlitherDb = await fileExists(path.join(ctx.rootDir, "slither.db.json"));
  if (hasSlitherDb) {
    slitherArgs.push("--triage-database", path.join(ctx.rootDir, "slither.db.json"));
  }

  await runCommand(ctx.tools.slither, slitherArgs, {
    cwd: ctx.rootDir,
    stream: opts.streamOutput && opts.verbose,
  });

  if (!(await fileExists(slitherJsonPath))) {
    return {
      id: "P04",
      name: "Static Analysis",
      status: "FAIL",
      score: 0,
      maxScore: 15,
      summary: "Slither failed to produce a JSON report (check compiler setup)",
      checks: [
        {
          id: "P04.slither",
          label: "Slither (0 untriaged C/H/M)",
          status: "FAIL",
          score: 0,
          maxScore: 15,
          summary: "Slither failed to produce JSON output",
        },
      ],
      advisoryNotes,
    };
  }

  const parsedSlither = JSON.parse(await readFile(slitherJsonPath, "utf8")) as SlitherJsonOutput;
  const detectors = parsedSlither.results?.detectors ?? [];

  for (const finding of detectors) {
    const impact = (finding.impact ?? "").toLowerCase();
    if (impact !== "critical" && impact !== "high" && impact !== "medium") continue;

    const firstEl = finding.elements?.find((el) =>
      matchesScope(el.source_mapping?.filename_relative, scopeSet)
    );
    if (!firstEl) continue;

    const file = firstEl.source_mapping?.filename_relative ?? "unknown";
    const line = firstEl.source_mapping?.lines?.[0] ?? 0;
    const detectorId = finding.check ?? "unknown-detector";

    const inlineDisabled =
      line > 0 && (await hasInlineSlitherDisable(ctx.rootDir, file, line, detectorId));
    const inKnownIssues =
      knownIssues.length > 0 &&
      knownIssues.includes(detectorId.toLowerCase()) &&
      knownIssues.includes(path.basename(file).toLowerCase());

    if (inlineDisabled || inKnownIssues) {
      triagedCount += 1;
    } else {
      untriagedFindings.push(`[slither:${impact.toUpperCase()}] ${detectorId} @ ${file}:${line}`);
    }
  }

  // 2. Run Aderyn ONLY if already installed in PATH (never offered for install — retired Nov 2026)
  let aderynRan = false;
  if (ctx.tools.aderyn) {
    aderynRan = true;
    const aderynJsonPath = path.join(tmpDir, "aderyn-report.json");
    opts.onPhase?.("P04: Existing Aderyn binary detected — running offline legacy scan...");
    await runCommand(
      ctx.tools.aderyn,
      ["-o", aderynJsonPath, "--skip-update-check", "--path-excludes", "lib/,test/,node_modules/"],
      { cwd: ctx.rootDir, stream: opts.streamOutput && opts.verbose }
    );
    if (await fileExists(aderynJsonPath)) {
      try {
        const aderynData = JSON.parse(await readFile(aderynJsonPath, "utf8")) as AderynJsonOutput;
        const allIssues: Array<{ sev: string; issue: AderynIssue }> = [
          ...(aderynData.high_issues?.issues ?? []).map((issue) => ({ sev: "HIGH", issue })),
          ...(aderynData.medium_issues?.issues ?? []).map((issue) => ({ sev: "MEDIUM", issue })),
        ];
        for (const { sev, issue } of allIssues) {
          const detName = issue.detector_name ?? issue.title ?? "aderyn-issue";
          for (const inst of issue.instances ?? []) {
            if (!matchesScope(inst.contract_path, scopeSet)) continue;
            const file = inst.contract_path ?? "unknown";
            const line = inst.line_no ?? 0;
            const inKnown =
              knownIssues.length > 0 &&
              knownIssues.includes(detName.toLowerCase()) &&
              knownIssues.includes(path.basename(file).toLowerCase());
            if (inKnown) {
              triagedCount += 1;
            } else {
              untriagedFindings.push(`[aderyn:${sev}] ${detName} @ ${file}:${line}`);
            }
          }
        }
      } catch {
        advisoryNotes.push("Warning: Existing aderyn binary emitted unreadable JSON output.");
      }
    }
  }

  const enginesLabel = aderynRan ? "slither + aderyn" : "slither";
  const passed = untriagedFindings.length === 0;
  const check: CheckDetail = {
    id: "P04.static",
    label: `Static analysis (${enginesLabel})`,
    status: passed ? "PASS" : "FAIL",
    score: passed ? 15 : 0,
    maxScore: 15,
    summary: passed
      ? `0 untriaged C/H/M findings via ${enginesLabel}${triagedCount > 0 ? ` (${triagedCount} triaged)` : ""}`
      : `${untriagedFindings.length} untriaged C/H/M finding(s) via ${enginesLabel}`,
    details: untriagedFindings.slice(0, 25),
  };

  return {
    id: "P04",
    name: "Static Analysis",
    status: check.status,
    score: check.score,
    maxScore: 15,
    summary: check.summary,
    checks: [check],
    advisoryNotes,
  };
}
