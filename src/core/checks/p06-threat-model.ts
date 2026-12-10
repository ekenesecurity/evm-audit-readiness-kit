import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileExists, walkFiles } from "../runner.js";
import type { CheckDetail, PillarResult, ProjectContext, TrackedDocKey } from "../types.js";

interface DocCorpusEntry {
  relPath: string;
  content: string;
  wordCount: number;
  hasTodo: boolean;
}

function countWords(text: string): number {
  return text.replace(/[#>*_`|-]/g, " ").trim().split(/\s+/).filter(Boolean).length;
}

async function loadSecurityDocs(
  rootDir: string,
  cachedFiles?: Record<TrackedDocKey, string | null>
): Promise<DocCorpusEntry[]> {
  const allFiles = await walkFiles(rootDir);
  const candidateSet = new Set<string>();

  // Always prioritize cache-resolved locations (even if moved into a custom folder)
  if (cachedFiles) {
    for (const key of ["threatModel", "rolesMatrix", "knownIssues"] as const) {
      const p = cachedFiles[key];
      if (p && (await fileExists(path.join(rootDir, p)))) {
        candidateSet.add(p);
      }
    }
  }

  for (const f of allFiles) {
    const lower = f.toLowerCase();
    if (!/\.(md|markdown|txt)$/i.test(lower)) continue;
    if (
      lower.startsWith("audit-readiness/") ||
      !lower.includes("/") ||
      lower.startsWith("docs/") ||
      lower.startsWith("security/") ||
      lower.startsWith("audit/")
    ) {
      candidateSet.add(f);
    }
  }

  const entries: DocCorpusEntry[] = [];
  for (const rel of candidateSet) {
    try {
      const content = await readFile(path.join(rootDir, rel), "utf8");
      entries.push({
        relPath: rel,
        content,
        wordCount: countWords(content),
        hasTodo: /\bTODO:/i.test(content),
      });
    } catch {
      // skip unreadable
    }
  }
  return entries;
}

export async function checkP06ThreatModel(
  ctx: ProjectContext,
  cachedFiles?: Record<TrackedDocKey, string | null>
): Promise<PillarResult> {
  const docs = await loadSecurityDocs(ctx.rootDir, cachedFiles);
  const checks: CheckDetail[] = [];

  // 1. STRIDE / Threat Model (3 pts)
  const cachedThreat = cachedFiles?.threatModel
    ? docs.find((d) => d.relPath === cachedFiles.threatModel)
    : undefined;
  const dedicatedThreat =
    cachedThreat ??
    docs.find((d) => /(stride|threat[-_ ]?model)/i.test(path.basename(d.relPath)));
  const inlineThreat = docs.find(
    (d) =>
      /^#{1,4}\s+.*(threat\s+model|stride)/im.test(d.content) &&
      /(spoofing|tampering|repudiation|information disclosure|denial of service|elevation of privilege|attack vector)/i.test(
        d.content
      )
  );
  const threatDoc = dedicatedThreat ?? inlineThreat;

  if (!threatDoc) {
    checks.push({
      id: "P06.threat",
      label: "STRIDE Threat Model",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: "STRIDE-THREAT-MODEL.md (or Threat Model section) missing",
    });
  } else if (threatDoc.hasTodo || threatDoc.wordCount < 120) {
    checks.push({
      id: "P06.threat",
      label: "STRIDE Threat Model",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: `${threatDoc.relPath} is an unfilled stub (${threatDoc.wordCount} words${threatDoc.hasTodo ? ", contains TODO:" : ""})`,
    });
  } else {
    checks.push({
      id: "P06.threat",
      label: "STRIDE Threat Model",
      status: "PASS",
      score: 3,
      maxScore: 3,
      summary: `Threat model verified in ${threatDoc.relPath}`,
    });
  }

  // 2. Roles & Trust Matrix (3 pts)
  const cachedRoles = cachedFiles?.rolesMatrix
    ? docs.find((d) => d.relPath === cachedFiles.rolesMatrix)
    : undefined;
  const dedicatedRoles =
    cachedRoles ??
    docs.find((d) =>
      /(roles|trust[-_ ]?matrix|trust[-_ ]?model|access[-_ ]?control)/i.test(path.basename(d.relPath))
    );
  const inlineRoles = docs.find(
    (d) =>
      /^#{1,4}\s+.*(roles|trust\s+matrix|trust\s+assumptions|access\s+control|privileged)/im.test(
        d.content
      ) && /\|.+\|/.test(d.content)
  );
  const rolesDoc = dedicatedRoles ?? inlineRoles;

  if (!rolesDoc) {
    checks.push({
      id: "P06.roles",
      label: "Roles & Trust Matrix",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: "ROLES-TRUST-MATRIX.md (or Roles/Permissions table) missing",
    });
  } else if (rolesDoc.hasTodo || rolesDoc.wordCount < 80) {
    checks.push({
      id: "P06.roles",
      label: "Roles & Trust Matrix",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: `${rolesDoc.relPath} is an unfilled stub (${rolesDoc.wordCount} words${rolesDoc.hasTodo ? ", contains TODO:" : ""})`,
    });
  } else {
    checks.push({
      id: "P06.roles",
      label: "Roles & Trust Matrix",
      status: "PASS",
      score: 3,
      maxScore: 3,
      summary: `Roles & Trust Matrix verified in ${rolesDoc.relPath}`,
    });
  }

  // 3. Weird-token & external integration assumptions (2 pts)
  const weirdTokenKeywords =
    /(fee[- ]on[- ]transfer|rebasing|erc[- ]?777|weird[- ]?(erc20|token)|non[- ]standard\s+erc20|missing\s+return\s+value|low[- ]decimal|usdt|oracle\s+staleness)/i;
  const weirdDoc = docs.find((d) => !d.hasTodo && weirdTokenKeywords.test(d.content));
  if (weirdDoc) {
    checks.push({
      id: "P06.tokens",
      label: "Weird-token & integration assumptions",
      status: "PASS",
      score: 2,
      maxScore: 2,
      summary: `Token/integration assumptions documented in ${weirdDoc.relPath}`,
    });
  } else {
    checks.push({
      id: "P06.tokens",
      label: "Weird-token & integration assumptions",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary:
        "No non-stub weird-ERC20 / integration assumptions found (fee-on-transfer, rebasing, ERC-777, oracle assumptions)",
    });
  }

  // 4. Known Issues register (2 pts)
  const cachedKnown = cachedFiles?.knownIssues
    ? docs.find((d) => d.relPath === cachedFiles.knownIssues)
    : undefined;
  const dedicatedKnown =
    cachedKnown ?? docs.find((d) => /known[-_ ]?issues/i.test(path.basename(d.relPath)));
  const inlineKnown = docs.find((d) => /^#{1,4}\s+.*known\s+issues/im.test(d.content));
  const knownDoc = dedicatedKnown ?? inlineKnown;

  if (!knownDoc) {
    checks.push({
      id: "P06.known",
      label: "Known Issues register",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary: "KNOWN_ISSUES.md (or `## Known Issues` section) missing",
    });
  } else if (knownDoc.hasTodo) {
    checks.push({
      id: "P06.known",
      label: "Known Issues register",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary: `${knownDoc.relPath} contains unfilled TODO: placeholders`,
    });
  } else {
    checks.push({
      id: "P06.known",
      label: "Known Issues register",
      status: "PASS",
      score: 2,
      maxScore: 2,
      summary: `Known Issues register verified in ${knownDoc.relPath}`,
    });
  }

  const score = checks.reduce((s, c) => s + c.score, 0);
  const maxScore = 10;
  const status: PillarResult["status"] = checks.every((c) => c.status === "PASS")
    ? "PASS"
    : checks.some((c) => c.status === "FAIL")
      ? "FAIL"
      : "WARN";

  const summary =
    status === "PASS"
      ? "STRIDE threat model, roles matrix, weird-token notes, and Known Issues verified"
      : checks.find((c) => c.status !== "PASS")?.summary ?? "Threat model or register missing";

  return {
    id: "P06",
    name: "Threat Model & Registers",
    status,
    score,
    maxScore,
    summary,
    checks,
  };
}
