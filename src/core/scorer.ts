import { ALL_TRACKED_DOC_KEYS } from "./cache.js";
import { redactText } from "./redact.js";
import type {
  CacheResolution,
  CheckStatus,
  PillarResult,
  ProjectContext,
  ReadinessReport,
  ScopeData,
  TrackedDocKey,
} from "./types.js";

const HARD_BLOCKER_CHECK_IDS = new Set([
  "P01.file",
  "P01.hygiene",
  "P02.compile",
  "P03a.unit",
  "P04.static",
]);

export function buildReport(
  version: string,
  ctx: ProjectContext,
  scope: ScopeData,
  cache: CacheResolution,
  pillars: PillarResult[],
  knownSecretUrl?: string
): ReadinessReport {
  const sanitizedPillars: PillarResult[] = pillars.map((p) => ({
    ...p,
    summary: redactText(p.summary, knownSecretUrl),
    advisoryNotes: p.advisoryNotes?.map((n) => redactText(n, knownSecretUrl)),
    checks: p.checks.map((c) => ({
      ...c,
      summary: redactText(c.summary, knownSecretUrl),
      skipReason: c.skipReason ? redactText(c.skipReason, knownSecretUrl) : undefined,
      details: c.details?.map((d) => redactText(d, knownSecretUrl)),
    })),
  }));

  const score = sanitizedPillars.reduce((acc, p) => acc + p.score, 0);
  const maxScore = sanitizedPillars.reduce((acc, p) => acc + p.maxScore, 0);

  let totalChecks = 0;
  let verifiedChecks = 0;
  let skippedCount = 0;
  let hardBlockerFailed = false;

  const advisoryNotes: string[] = [];

  for (const pillar of sanitizedPillars) {
    if (pillar.advisoryNotes) {
      advisoryNotes.push(...pillar.advisoryNotes);
    }
    for (const chk of pillar.checks) {
      totalChecks += 1;
      if (chk.status === "SKIP") {
        skippedCount += 1;
      } else {
        verifiedChecks += 1;
      }
      if (chk.status === "FAIL" && HARD_BLOCKER_CHECK_IDS.has(chk.id)) {
        hardBlockerFailed = true;
      }
    }
  }

  let status: CheckStatus = "PASS";
  if (hardBlockerFailed || sanitizedPillars.some((p) => p.status === "FAIL")) {
    status = "FAIL";
  } else if (skippedCount > 0 || sanitizedPillars.some((p) => p.status === "WARN")) {
    status = "WARN";
  }

  // Only offer starter templates for docs that do not exist anywhere in the repo
  const missingTemplateKeys: TrackedDocKey[] = ALL_TRACKED_DOC_KEYS.filter(
    (key) => cache.files[key] === null
  );

  return {
    version,
    timestamp: new Date().toISOString(),
    platform: ctx.platform.label,
    rootDir: ctx.rootDir,
    framework: ctx.framework,
    score,
    maxScore,
    status,
    hardBlockerFailed,
    skippedCount,
    verifiedChecks,
    totalChecks,
    pillars: sanitizedPillars,
    scope: {
      file: scope.filePath,
      inScopeCount: scope.existingInScopeFiles.length,
      commitSha: scope.commitSha,
      shaMatchesHead: scope.shaMatchesHead,
    },
    cache: {
      file: cache.cachePath,
      hadExistingCache: cache.hadExistingCache,
      healed: cache.healed,
      locations: { ...cache.files },
    },
    missingTemplateKeys,
    advisoryNotes: [...new Set(advisoryNotes)],
  };
}
