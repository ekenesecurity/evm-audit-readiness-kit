import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileExists, runCommand, walkFiles } from "../runner.js";
import type { CheckDetail, PillarResult, ProjectContext, RunOptions, ScopeData } from "../types.js";

const DEFAULT_FORGE_SIGNATURES = [
  "foundry is a blazing fast, portable",
  "script/counter.s.sol",
  "foundry consists of:",
  "forge: ethereum testing framework",
  "https://book.getfoundry.sh/",
];

function countWords(text: string): number {
  const cleaned = text.replace(/```[\s\S]*?```/g, " ").replace(/[#>*_`|-]/g, " ");
  return cleaned.trim().split(/\s+/).filter(Boolean).length;
}

interface LintspecDiagEntry {
  message?: string;
  span?: { start?: { line?: number } };
}

interface LintspecItemEntry {
  name?: string;
  parent?: string | null;
  span?: { start?: { line?: number } };
  diags?: LintspecDiagEntry[];
  diagnostics?: LintspecDiagEntry[];
}

interface LintspecFileEntry {
  path?: string;
  items?: LintspecItemEntry[];
}

function extractJsonPayload(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) return trimmed;

  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return trimmed.slice(firstBracket, lastBracket + 1);
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

function toRelativeDisplayPath(filePath: string | undefined, rootDir: string): string {
  if (!filePath) return "file";
  if (path.isAbsolute(filePath)) {
    const rel = path.relative(rootDir, filePath).replace(/\\/g, "/");
    if (rel && !rel.startsWith("..")) return rel;
  }
  return filePath.replace(/\\/g, "/");
}

/**
 * Parses `lintspec` output whether JSON was written to stdout or stderr
 * (beeb/lintspec writes diagnostics to stderr by default) and handles both
 * `item.diags` and `item.diagnostics` schemas without ever counting JSON lines as issues.
 */
export function parseLintspecOutput(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  rootDir: string
): { issueCount: number; details: string[] } {
  const candidates = [stdout, stderr, `${stdout}\n${stderr}`];
  for (const streamText of candidates) {
    const payload = extractJsonPayload(streamText);
    if (!payload) continue;
    try {
      const parsed = JSON.parse(payload) as unknown;
      const fileEntries: LintspecFileEntry[] = Array.isArray(parsed)
        ? (parsed as LintspecFileEntry[])
        : typeof parsed === "object" && parsed !== null
          ? [parsed as LintspecFileEntry]
          : [];

      let issueCount = 0;
      const details: string[] = [];

      for (const fileEntry of fileEntries) {
        const displayPath = toRelativeDisplayPath(fileEntry.path, rootDir);
        for (const item of fileEntry.items ?? []) {
          const itemDiags = item.diags ?? item.diagnostics;
          const itemLine = item.span?.start?.line ?? 0;
          const itemLabel = item.parent && item.name
            ? `${item.parent}.${item.name}`
            : item.name ?? "";

          if (Array.isArray(itemDiags) && itemDiags.length > 0) {
            for (const diag of itemDiags) {
              issueCount += 1;
              const line = diag.span?.start?.line ?? itemLine;
              const loc = line > 0 ? `${displayPath}:${line}` : displayPath;
              const prefix = itemLabel ? `${itemLabel}: ` : "";
              details.push(`${loc} ${prefix}${diag.message ?? "Missing NatSpec"}`);
            }
          } else if (!Array.isArray(itemDiags)) {
            issueCount += 1;
            const loc = itemLine > 0 ? `${displayPath}:${itemLine}` : displayPath;
            details.push(`${loc} ${itemLabel ? `${itemLabel}: ` : ""}Missing NatSpec`);
          }
        }
      }

      return { issueCount, details };
    } catch {
      // try next stream candidate
    }
  }

  // Non-JSON plain-text fallback
  if (exitCode !== 0) {
    const lines = `${stdout}\n${stderr}`
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return {
      issueCount: Math.max(1, lines.length),
      details: lines.slice(0, 20),
    };
  }

  return { issueCount: 0, details: [] };
}

export async function checkP05DocsAndNatSpec(
  ctx: ProjectContext,
  scope: ScopeData,
  opts: RunOptions
): Promise<PillarResult> {
  const checks: CheckDetail[] = [];

  // 1. Auditor README (3 pts)
  let readmeContent = "";
  const readmePath = path.join(ctx.rootDir, "README.md");
  const hasReadme = await fileExists(readmePath);
  if (!hasReadme) {
    checks.push({
      id: "P05.readme",
      label: "Auditor README (non-default)",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: "README.md is missing",
    });
  } else {
    readmeContent = await readFile(readmePath, "utf8");
    const lower = readmeContent.toLowerCase();
    const matchedForgeSigs = DEFAULT_FORGE_SIGNATURES.filter((sig) => lower.includes(sig));
    const words = countWords(readmeContent);

    if (matchedForgeSigs.length >= 2) {
      checks.push({
        id: "P05.readme",
        label: "Auditor README (non-default)",
        status: "FAIL",
        score: 0,
        maxScore: 3,
        summary: "README.md appears to be default Foundry boilerplate",
        details: matchedForgeSigs.map((s) => `Matched boilerplate: "${s}"`),
      });
    } else if (words < 300) {
      checks.push({
        id: "P05.readme",
        label: "Auditor README (non-default)",
        status: "WARN",
        score: 1,
        maxScore: 3,
        summary: `README.md is short (${words} words; recommended >= 300 words for auditor onboarding)`,
      });
    } else {
      checks.push({
        id: "P05.readme",
        label: "Auditor README (non-default)",
        status: "PASS",
        score: 3,
        maxScore: 3,
        summary: `Custom auditor README present (${words} words)`,
      });
    }
  }

  // 2. Architecture / fund-flow diagram & numbered invariants (2 pts)
  const allFiles = await walkFiles(ctx.rootDir);
  const docFiles = allFiles.filter(
    (f) =>
      f === "README.md" ||
      f.toLowerCase() === "invariants.md" ||
      f.startsWith("audit-readiness/") ||
      f.startsWith("docs/") ||
      f.startsWith("security/")
  );

  let hasDiagram = false;
  let hasNumberedInvariants = false;

  for (const rel of docFiles) {
    if (/\.(png|svg|jpg|jpeg|webp|drawio|excalidraw)$/i.test(rel)) {
      if (/(arch|flow|diagram|fund|system|protocol)/i.test(rel)) {
        hasDiagram = true;
      }
      continue;
    }
    if (!/\.(md|markdown|txt)$/i.test(rel)) continue;
    const text = rel === "README.md" ? readmeContent : await readFile(path.join(ctx.rootDir, rel), "utf8");
    if (
      /```mermaid[\s\S]+?```/i.test(text) ||
      /!\[[^\]]*(?:arch|flow|diagram|system|fund)[^\]]*\]\([^)]+\)/i.test(text)
    ) {
      hasDiagram = true;
    }
    const isInvFile = /invariant/i.test(path.basename(rel));
    const hasInvHeading = /^#{1,4}\s+.*invariant/im.test(text);
    const hasNumberedItems = /^\s*(?:1\.|INV[-_ ]?0?1\b|I1[:.)])/im.test(text);
    if ((isInvFile || hasInvHeading) && hasNumberedItems && !/\bTODO:/i.test(text)) {
      hasNumberedInvariants = true;
    }
  }

  if (hasDiagram && hasNumberedInvariants) {
    checks.push({
      id: "P05.arch",
      label: "Architecture diagram & numbered invariants",
      status: "PASS",
      score: 2,
      maxScore: 2,
      summary: "Architecture/fund-flow diagram and numbered invariants found",
    });
  } else {
    const missing: string[] = [];
    if (!hasDiagram) missing.push("No Mermaid or image architecture/fund-flow diagram found in README.md or docs/");
    if (!hasNumberedInvariants) missing.push("No numbered invariants list found (INVARIANTS.md or `## Invariants` heading)");
    checks.push({
      id: "P05.arch",
      label: "Architecture diagram & numbered invariants",
      status: hasDiagram || hasNumberedInvariants ? "WARN" : "FAIL",
      score: hasDiagram || hasNumberedInvariants ? 1 : 0,
      maxScore: 2,
      summary: missing.join("; "),
      details: missing,
    });
  }

  // 3. NatSpec linting via lintspec (5 pts)
  if (opts.fastOnly) {
    checks.push({
      id: "P05.natspec",
      label: "NatSpec coverage (lintspec)",
      status: "SKIP",
      score: 0,
      maxScore: 5,
      summary: "Skipped in fast structure-only mode",
      skipReason: "fast structure-only mode",
    });
  } else if (opts.skippedTools.has("lintspec") || !ctx.tools.lintspec) {
    const reason = opts.skippedTools.has("lintspec")
      ? "skipped at user request in Phase 0"
      : "lintspec not found in PATH";
    checks.push({
      id: "P05.natspec",
      label: "NatSpec coverage (lintspec)",
      status: "SKIP",
      score: 0,
      maxScore: 5,
      summary: `NatSpec: 0/5 — skipped (${reason})`,
      skipReason: reason,
    });
  } else {
    const targets =
      scope.existingInScopeFiles.length > 0
        ? scope.existingInScopeFiles
        : allFiles.filter(
            (f) => (f.startsWith("src/") || f.startsWith("contracts/")) && f.endsWith(".sol")
          );

    if (targets.length === 0) {
      checks.push({
        id: "P05.natspec",
        label: "NatSpec coverage (lintspec)",
        status: "FAIL",
        score: 0,
        maxScore: 5,
        summary: "No in-scope Solidity files found to lint with lintspec",
      });
    } else {
      opts.onPhase?.(`P05: Running lintspec across ${targets.length} in-scope contract(s)...`);
      // Pass --json AND LS_OUTPUT_JSON=true for compatibility across lintspec versions;
      // never stream raw JSON to terminal (parsed diagnostics show cleanly under --verbose).
      const res = await runCommand(ctx.tools.lintspec, ["--json", ...targets], {
        cwd: ctx.rootDir,
        env: { LS_OUTPUT_JSON: "true" },
        stream: false,
      });

      const parsed = parseLintspecOutput(res.stdout, res.stderr, res.exitCode, ctx.rootDir);

      if (res.exitCode === 0 && parsed.issueCount === 0) {
        checks.push({
          id: "P05.natspec",
          label: "NatSpec coverage (lintspec)",
          status: "PASS",
          score: 5,
          maxScore: 5,
          summary: `lintspec passed with 0 NatSpec issues across ${targets.length} contract(s)`,
        });
      } else {
        checks.push({
          id: "P05.natspec",
          label: "NatSpec coverage (lintspec)",
          status: "FAIL",
          score: 0,
          maxScore: 5,
          summary: `lintspec reported ${parsed.issueCount} NatSpec issue(s)`,
          details: parsed.details.slice(0, 50),
        });
      }
    }
  }

  const score = checks.reduce((s, c) => s + c.score, 0);
  const maxScore = 10;
  const status: PillarResult["status"] = checks.some((c) => c.status === "FAIL")
    ? "FAIL"
    : checks.some((c) => c.status === "SKIP")
      ? "SKIP"
      : checks.some((c) => c.status === "WARN")
        ? "WARN"
        : "PASS";

  const summary =
    status === "PASS"
      ? "Auditor README, architecture diagram, invariants, and NatSpec passing"
      : checks.find((c) => c.status !== "PASS")?.summary ?? "Documentation gaps found";

  return {
    id: "P05",
    name: "Auditor Docs & NatSpec",
    status,
    score,
    maxScore,
    summary,
    checks,
  };
}
