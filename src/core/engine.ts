import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveTrackedFiles } from "./cache.js";
import { checkP01Scope } from "./checks/p01-scope.js";
import { checkP02Build } from "./checks/p02-build.js";
import { checkP03aTests } from "./checks/p03a-tests.js";
import { checkP03bFuzzAndMutation } from "./checks/p03b-fuzz-mutate.js";
import { checkP04StaticAnalysis } from "./checks/p04-static-analysis.js";
import { checkP05DocsAndNatSpec } from "./checks/p05-docs-natspec.js";
import { checkP06ThreatModel } from "./checks/p06-threat-model.js";
import { checkP07DeployAndFork } from "./checks/p07-deploy-fork.js";
import { detectProject } from "./detector.js";
import { parseScope } from "./scope.js";
import { buildReport } from "./scorer.js";
import type { PillarId, PillarResult, ProjectContext, ReadinessReport, RunOptions } from "./types.js";

export const KIT_VERSION = "1.0.0";

export function shouldRunPillar(target: PillarId | undefined, id: PillarId): boolean {
  return !target || target.toLowerCase() === id.toLowerCase();
}

export async function runAuditReadiness(
  options: RunOptions,
  preDetectedContext?: ProjectContext
): Promise<ReadinessReport> {
  const ctx = preDetectedContext ?? (await detectProject(options.rootDir));
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "prefreeze-"));

  const cleanup = async (): Promise<void> => {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  };

  const onSignal = (): void => {
    void cleanup().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    // Phase 1a: Resolve & self-heal tracked readiness file locations via `.prefreeze-cache.json`
    const cache = await resolveTrackedFiles(ctx.rootDir, {
      updateCache: options.updateCache !== false,
    });
    if (cache.healed.length > 0) {
      const summary = cache.healed
        .map((h) => `${h.key}: ${h.from ?? "missing"} -> ${h.to ?? "missing"}`)
        .join(", ");
      options.onPhase?.(`Updated ${cache.cachePath} (${summary})`);
    }

    // Phase 1b: Parse SCOPE.md once as the single source of truth for P01-P07
    options.onPhase?.("Phase 1: Analyzing SCOPE.md, git metadata, and local structure...");
    const scope = await parseScope(ctx.rootDir, ctx.tools.git, cache.files.scope);

    const pillars: PillarResult[] = [];

    if (shouldRunPillar(options.pillar, "P01")) {
      pillars.push(checkP01Scope(scope));
    }
    if (shouldRunPillar(options.pillar, "P02")) {
      pillars.push(await checkP02Build(ctx, scope, options));
    }
    if (shouldRunPillar(options.pillar, "P03a")) {
      pillars.push(await checkP03aTests(ctx, scope, options, tmpDir));
    }
    if (shouldRunPillar(options.pillar, "P03b")) {
      pillars.push(await checkP03bFuzzAndMutation(ctx, scope, options, tmpDir));
    }
    if (shouldRunPillar(options.pillar, "P04")) {
      pillars.push(
        await checkP04StaticAnalysis(ctx, scope, options, tmpDir, cache.files.knownIssues)
      );
    }
    if (shouldRunPillar(options.pillar, "P05")) {
      pillars.push(await checkP05DocsAndNatSpec(ctx, scope, options));
    }
    if (shouldRunPillar(options.pillar, "P06")) {
      pillars.push(await checkP06ThreatModel(ctx, cache.files));
    }
    if (shouldRunPillar(options.pillar, "P07")) {
      pillars.push(await checkP07DeployAndFork(ctx, options, cache.files.auditIntake));
    }

    return buildReport(KIT_VERSION, ctx, scope, cache, pillars, options.forkUrl);
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await cleanup();
  }
}

export * from "./types.js";
export {
  AUDIT_READINESS_DIR,
  CACHE_FILENAME,
  REPORT_FILENAME,
  findDocLocation,
  readCache,
  resolveTrackedFiles,
  writeCache,
} from "./cache.js";
export { detectPlatform, detectProject, resolveHardhatCli } from "./detector.js";
export { parseScope } from "./scope.js";
export { parseLcovInScope } from "./lcov.js";
export { redactText, redactUrl } from "./redact.js";
export { parseLintspecOutput } from "./checks/p05-docs-natspec.js";
