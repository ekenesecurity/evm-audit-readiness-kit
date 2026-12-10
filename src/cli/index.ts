#!/usr/bin/env node
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { REPORT_FILENAME } from "../core/cache.js";
import { detectProject } from "../core/detector.js";
import { KIT_VERSION, runAuditReadiness } from "../core/engine.js";
import { resolveHardhatInvocation } from "../core/runner.js";
import type { PillarId } from "../core/types.js";
import { getTemplateByKey } from "../templates/index.js";
import { formatMarkdownReport, formatTerminalReport } from "./formatters.js";
import { runInit } from "./init.js";
import { runPreflight } from "./preflight.js";

const VALID_PILLARS = new Set<PillarId>(["P01", "P02", "P03a", "P03b", "P04", "P05", "P06", "P07"]);

function printHelp(): void {
  process.stdout.write(`prefreeze v${KIT_VERSION}
Local-first EVM smart contract audit readiness checker (P01-P07).
Zero runtime dependencies. Zero telemetry. Never reads .env or private keys.

USAGE:
  prefreeze [check] [path] [options]
  prefreeze init [path]

OPTIONS:
  --ci                  Non-interactive CI mode (implies --no-install, --no-report, no prompts)
  --no-install          Skip Phase 0 missing-tool install prompts
  --no-cache            Do not write/update .prefreeze-cache.json
  --no-report           Do not auto-write ${REPORT_FILENAME} in the repo root
  --fast                Run Phase 1 fast structure & hygiene checks only
  --fork-url <url>      RPC URL for P07 fork check (kept in memory, redacted in output)
  --min-coverage <n>    Minimum in-scope line coverage percentage (default: 85)
  --min-score <n>       Minimum score required to exit 0
  --no-fail             Always exit 0 on valid runs
  --pillar <id>         Run a single pillar (P01, P02, P03a, P03b, P04, P05, P06, P07)
  --json                Output machine-readable JSON report to stdout
  --markdown            Output GitHub-flavored Markdown report to stdout
  --out-json <path>     Write JSON report to a file (can combine with --out-md)
  --out-md <path>       Write Markdown report to a file (single-run CI support)
  --verbose             Stream full tool logs and include all line-level findings in terminal
  -v, --version         Print version
  -h, --help            Show help
`);
}

async function main(): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      strict: true,
      options: {
        ci: { type: "boolean", default: false },
        "no-install": { type: "boolean", default: false },
        "no-cache": { type: "boolean", default: false },
        "no-report": { type: "boolean", default: false },
        fast: { type: "boolean", default: false },
        "fork-url": { type: "string" },
        "min-coverage": { type: "string", default: "85" },
        "min-score": { type: "string" },
        "no-fail": { type: "boolean", default: false },
        pillar: { type: "string" },
        json: { type: "boolean", default: false },
        markdown: { type: "boolean", default: false },
        "out-json": { type: "string" },
        "out-md": { type: "string" },
        verbose: { type: "boolean", default: false },
        version: { type: "boolean", short: "v", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    process.stderr.write(`Error: ${(err as Error).message}\nRun with --help for usage.\n`);
    process.exit(2);
  }

  const values = parsed.values;
  if (values.help) {
    printHelp();
    process.exit(0);
  }
  if (values.version) {
    process.stdout.write(`${KIT_VERSION}\n`);
    process.exit(0);
  }

  const positionals = parsed.positionals;
  let command: "check" | "init" = "check";
  let targetArg = ".";

  if (positionals[0] === "init" || positionals[0] === "check") {
    command = positionals[0];
    targetArg = positionals[1] ?? ".";
  } else if (positionals[0]) {
    targetArg = positionals[0];
  }

  const rootDir = path.resolve(process.cwd(), targetArg);
  try {
    const st = await stat(rootDir);
    if (!st.isDirectory()) {
      process.stderr.write(`Error: Target path is not a directory: ${rootDir}\n`);
      process.exit(2);
    }
  } catch {
    process.stderr.write(`Error: Target directory does not exist: ${rootDir}\n`);
    process.exit(2);
  }

  if (command === "init") {
    const res = await runInit(rootDir, { moveExistingToAuditReadiness: true });
    if (res.moved.length > 0) {
      process.stdout.write("Moved existing readiness files into audit-readiness/ (content preserved):\n");
      for (const m of res.moved) {
        process.stdout.write(`  → ${m.from} -> ${m.to}\n`);
      }
    }
    if (res.created.length > 0) {
      process.stdout.write("Created audit readiness templates:\n");
      for (const f of res.created) process.stdout.write(`  + ${f}\n`);
    }
    if (res.skipped.length > 0) {
      process.stdout.write("Skipped existing files (not overwritten):\n");
      for (const f of res.skipped) process.stdout.write(`  - ${f}\n`);
    }
    process.stdout.write(`Updated location cache: ${res.cachePath}\n`);
    process.stdout.write(
      "\nReplace all TODO: placeholders before running `prefreeze`.\n"
    );
    process.exit(0);
  }

  let pillarFilter: PillarId | undefined;
  if (values.pillar) {
    const matched = [...VALID_PILLARS].find(
      (p) => p.toLowerCase() === values.pillar?.toLowerCase()
    );
    if (!matched) {
      process.stderr.write(
        `Error: Unknown pillar "${values.pillar}". Valid pillars: ${[...VALID_PILLARS].join(", ")}\n`
      );
      process.exit(2);
    }
    pillarFilter = matched;
  }

  const minCoverage = Number.parseFloat(values["min-coverage"] ?? "85");
  if (Number.isNaN(minCoverage) || minCoverage < 0 || minCoverage > 100) {
    process.stderr.write("Error: --min-coverage must be a number between 0 and 100.\n");
    process.exit(2);
  }

  const minScore =
    values["min-score"] !== undefined ? Number.parseInt(values["min-score"], 10) : undefined;
  if (minScore !== undefined && (Number.isNaN(minScore) || minScore < 0 || minScore > 100)) {
    process.stderr.write("Error: --min-score must be an integer between 0 and 100.\n");
    process.exit(2);
  }

  const initialCtx = await detectProject(rootDir);
  if (initialCtx.framework === "unknown") {
    process.stderr.write(
      `Error: No Foundry (foundry.toml) or Hardhat (hardhat.config.*) project detected in ${rootDir}\n`
    );
    process.exit(2);
  }

  const ci = Boolean(values.ci);
  const noInstall = Boolean(values["no-install"]) || ci;
  const noReport = Boolean(values["no-report"]) || ci;
  const fastOnly = Boolean(values.fast);
  const jsonOrMarkdown = Boolean(values.json || values.markdown);
  const updateCache = !Boolean(values["no-cache"]);

  if (!fastOnly) {
    if (initialCtx.hasFoundry && !initialCtx.hasHardhat && !initialCtx.tools.forge) {
      process.stderr.write(
        "Error: Foundry project detected but `forge` was not found in PATH. Install Foundry via https://getfoundry.sh or pass --fast for structure-only checks.\n"
      );
      process.exit(2);
    }
    if (
      initialCtx.hasHardhat &&
      !initialCtx.hasFoundry &&
      !resolveHardhatInvocation(initialCtx, ["--version"])
    ) {
      process.stderr.write(
        "Error: Hardhat project detected but neither local node_modules/hardhat nor npx was found. Run `npm install` or pass --fast for structure-only checks.\n"
      );
      process.exit(2);
    }
  }

  const preflight = await runPreflight(initialCtx, {
    ci,
    noInstall,
    fastOnly,
    forkUrl: values["fork-url"],
    jsonOrMarkdown,
  });

  const streamOutput = !jsonOrMarkdown && !fastOnly;
  const report = await runAuditReadiness(
    {
      rootDir,
      ci,
      noInstall,
      fastOnly,
      forkUrl: preflight.forkUrl,
      minCoverage,
      minScore,
      noFail: Boolean(values["no-fail"]),
      verbose: Boolean(values.verbose),
      pillar: pillarFilter,
      skippedTools: preflight.skippedTools,
      streamOutput,
      updateCache,
      onPhase: jsonOrMarkdown
        ? undefined
        : (msg) => {
            process.stdout.write(`\n▸ ${msg}\n`);
          },
    },
    preflight.ctx
  );

  const markdownOutput = formatMarkdownReport(report);

  // Optional explicit file outputs (enables single-run CI exports for JSON + Markdown simultaneously)
  if (values["out-json"]) {
    const outJsonAbs = path.resolve(process.cwd(), values["out-json"]);
    await mkdir(path.dirname(outJsonAbs), { recursive: true });
    await writeFile(outJsonAbs, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  let savedReportPath: string | undefined;
  if (values["out-md"]) {
    const outMdAbs = path.resolve(process.cwd(), values["out-md"]);
    await mkdir(path.dirname(outMdAbs), { recursive: true });
    await writeFile(outMdAbs, `${markdownOutput}\n`, "utf8");
    savedReportPath = outMdAbs;
  }

  // Auto-save rich Markdown report to `<rootDir>/prefreeze-output.md` (overwritten on each run)
  // on normal terminal runs; skip under --ci, --json, --markdown, or --no-report.
  if (!noReport && !jsonOrMarkdown) {
    const defaultReportAbs = path.join(rootDir, REPORT_FILENAME);
    if (savedReportPath !== defaultReportAbs) {
      await writeFile(defaultReportAbs, `${markdownOutput}\n`, "utf8");
    }
    savedReportPath = defaultReportAbs;
  }

  if (values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (values.markdown) {
    process.stdout.write(`${markdownOutput}\n`);
  } else {
    const useColor =
      Boolean(process.stdout.isTTY) && !ci && process.env["NO_COLOR"] === undefined;
    process.stdout.write(
      formatTerminalReport(report, {
        verbose: Boolean(values.verbose),
        color: useColor,
        reportPath: savedReportPath,
      })
    );
  }

  // Phase 4: Interactive post-check offer to generate missing readiness templates in audit-readiness/
  const isInteractive = !ci && !jsonOrMarkdown && Boolean(process.stdin.isTTY);
  if (isInteractive && report.missingTemplateKeys.length > 0) {
    const missingPaths = report.missingTemplateKeys
      .map((k) => getTemplateByKey(k)?.relPath)
      .filter((p): p is string => Boolean(p));

    if (missingPaths.length > 0) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        process.stdout.write(`Missing readiness docs detected: ${missingPaths.join(", ")}\n`);
        const answer = (
          await rl.question("Generate starter templates for these missing files now? [y/N]: ")
        )
          .trim()
          .toLowerCase();
        if (answer === "y" || answer === "yes") {
          const initRes = await runInit(rootDir, {
            onlyKeys: report.missingTemplateKeys,
            moveExistingToAuditReadiness: false,
          });
          if (initRes.created.length > 0) {
            process.stdout.write("Created starter templates:\n");
            for (const f of initRes.created) process.stdout.write(`  + ${f}\n`);
            process.stdout.write(
              `Updated location cache: ${initRes.cachePath}\nReplace TODO: placeholders and re-run to update your score.\n`
            );
          }
        }
      } finally {
        rl.close();
      }
    }
  }

  if (values["no-fail"]) {
    process.exit(0);
  }

  const belowMinScore = minScore !== undefined && report.score < minScore;
  if (report.hardBlockerFailed || belowMinScore || report.status === "FAIL") {
    process.exit(1);
  }
  process.exit(0);
}

void main();
