import type { CheckDetail, PillarResult, ScopeData } from "../types.js";

function deriveStatus(checks: CheckDetail[]): PillarResult["status"] {
  if (checks.every((c) => c.status === "PASS")) return "PASS";
  if (checks.some((c) => c.status === "FAIL")) return "FAIL";
  if (checks.some((c) => c.status === "WARN")) return "WARN";
  return "SKIP";
}

export function checkP01Scope(scope: ScopeData): PillarResult {
  const checks: CheckDetail[] = [];

  // 1. SCOPE.md exists & no unfilled TODO stubs (3 pts)
  if (!scope.exists) {
    checks.push({
      id: "P01.file",
      label: "SCOPE.md present",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: "SCOPE.md missing (expected in audit-readiness/SCOPE.md or repo root)",
      details: ["Run `prefreeze init` or accept the post-check prompt to generate audit-readiness/SCOPE.md."],
    });
  } else if (scope.hasTodoPlaceholders) {
    checks.push({
      id: "P01.file",
      label: "SCOPE.md present",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: `${scope.filePath} contains unfilled TODO: placeholders`,
    });
  } else {
    checks.push({
      id: "P01.file",
      label: "SCOPE.md present",
      status: "PASS",
      score: 3,
      maxScore: 3,
      summary: `${scope.filePath} present and populated`,
    });
  }

  // 2. Pinned 40-char commit SHA & clean tree (4 pts)
  if (!scope.commitSha) {
    checks.push({
      id: "P01.commit",
      label: "Pinned commit SHA & clean git tree",
      status: "FAIL",
      score: 0,
      maxScore: 4,
      summary: "No 40-character git commit SHA found in SCOPE.md",
    });
  } else if (scope.isGitRepo && scope.shaMatchesHead && scope.gitTreeClean) {
    checks.push({
      id: "P01.commit",
      label: "Pinned commit SHA & clean git tree",
      status: "PASS",
      score: 4,
      maxScore: 4,
      summary: `Commit ${scope.commitSha.slice(0, 10)} matches HEAD on clean tree`,
    });
  } else {
    const reasons: string[] = [];
    if (!scope.isGitRepo) {
      reasons.push("Directory is not a git repository (cannot verify HEAD SHA)");
    } else {
      if (!scope.shaMatchesHead) {
        reasons.push(
          `SCOPE.md SHA (${scope.commitSha.slice(0, 10)}) does not match HEAD (${scope.headSha?.slice(0, 10) ?? "none"})`
        );
      }
      if (!scope.gitTreeClean) {
        reasons.push("Working tree has uncommitted changes");
      }
    }
    checks.push({
      id: "P01.commit",
      label: "Pinned commit SHA & clean git tree",
      status: "WARN",
      score: 2,
      maxScore: 4,
      summary: reasons.join("; "),
      details: reasons,
    });
  }

  // 3. Explicit In-Scope and Out-of-Scope sections (3 pts)
  if (scope.hasInScopeSection && scope.hasOutOfScopeSection && scope.inScopeFiles.length > 0) {
    checks.push({
      id: "P01.sections",
      label: "In-Scope & Out-of-Scope sections",
      status: "PASS",
      score: 3,
      maxScore: 3,
      summary: `${scope.inScopeFiles.length} in-scope contract(s) declared with explicit out-of-scope section`,
    });
  } else {
    const missing: string[] = [];
    if (!scope.hasInScopeSection) missing.push("Missing `## In-Scope` heading");
    if (scope.inScopeFiles.length === 0) missing.push("No `.sol` contracts listed under In-Scope");
    if (!scope.hasOutOfScopeSection) missing.push("Missing `## Out-of-Scope` heading");
    checks.push({
      id: "P01.sections",
      label: "In-Scope & Out-of-Scope sections",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: missing.join("; "),
      details: missing,
    });
  }

  // 4. All listed in-scope .sol paths exist on disk (3 pts)
  if (scope.inScopeFiles.length > 0 && scope.missingInScopeFiles.length === 0) {
    checks.push({
      id: "P01.paths",
      label: "In-scope contract paths verified",
      status: "PASS",
      score: 3,
      maxScore: 3,
      summary: `All ${scope.existingInScopeFiles.length} in-scope contract(s) exist on disk`,
    });
  } else if (scope.inScopeFiles.length === 0) {
    checks.push({
      id: "P01.paths",
      label: "In-scope contract paths verified",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: "No in-scope contract paths to verify",
    });
  } else {
    checks.push({
      id: "P01.paths",
      label: "In-scope contract paths verified",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: `${scope.missingInScopeFiles.length} listed in-scope file(s) not found on disk`,
      details: scope.missingInScopeFiles.map((f) => `Missing: ${f}`),
    });
  }

  // 5. Scope hygiene: lib/, test/, mocks not in-scope, and lib/ + test/ in out-of-scope (2 pts)
  if (scope.prohibitedInScope.length > 0) {
    checks.push({
      id: "P01.hygiene",
      label: "Scope hygiene (lib/test/mocks excluded)",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary: `Prohibited paths found in In-Scope: ${scope.prohibitedInScope.join(", ")}`,
      details: scope.prohibitedInScope.map((p) => `Move out of scope: ${p}`),
    });
  } else if (!scope.exists) {
    checks.push({
      id: "P01.hygiene",
      label: "Scope hygiene (lib/test/mocks excluded)",
      status: "FAIL",
      score: 0,
      maxScore: 2,
      summary: "Cannot verify exclusions without SCOPE.md",
    });
  } else if (scope.libInOutOfScope && scope.testInOutOfScope) {
    checks.push({
      id: "P01.hygiene",
      label: "Scope hygiene (lib/test/mocks excluded)",
      status: "PASS",
      score: 2,
      maxScore: 2,
      summary: "lib/ and test/ explicitly excluded from scope",
    });
  } else {
    const missingExclusions: string[] = [];
    if (!scope.libInOutOfScope) missingExclusions.push("lib/ (or node_modules/) not listed under Out-of-Scope");
    if (!scope.testInOutOfScope) missingExclusions.push("test/ not listed under Out-of-Scope");
    checks.push({
      id: "P01.hygiene",
      label: "Scope hygiene (lib/test/mocks excluded)",
      status: "WARN",
      score: 1,
      maxScore: 2,
      summary: missingExclusions.join("; "),
      details: missingExclusions,
    });
  }

  const score = checks.reduce((s, c) => s + c.score, 0);
  const maxScore = 15;
  const status = deriveStatus(checks);
  const summary =
    status === "PASS"
      ? `${scope.existingInScopeFiles.length} in-scope contract(s) locked at ${scope.commitSha?.slice(0, 10) ?? "HEAD"}`
      : checks.find((c) => c.status === "FAIL" || c.status === "WARN")?.summary ?? "Scope gaps found";

  return {
    id: "P01",
    name: "Scope & Commit Lock",
    status,
    score,
    maxScore,
    summary,
    checks,
  };
}
