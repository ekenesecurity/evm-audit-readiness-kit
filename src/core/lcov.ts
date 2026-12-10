import path from "node:path";

export interface FileCoverage {
  file: string;
  linesFound: number;
  linesHit: number;
  pct: number;
}

export interface CoverageSummary {
  totalLinesFound: number;
  totalLinesHit: number;
  linePct: number;
  matchedFiles: FileCoverage[];
  ignoredFilesCount: number;
}

function normalizePath(p: string, rootDir?: string): string {
  let clean = p.trim().replace(/\\/g, "/");
  if (rootDir) {
    const normRoot = rootDir.replace(/\\/g, "/").replace(/\/$/, "") + "/";
    if (clean.startsWith(normRoot)) {
      clean = clean.slice(normRoot.length);
    }
  }
  return clean.replace(/^\.\//, "");
}

export function parseLcovInScope(
  lcovContent: string,
  inScopeFiles: string[],
  rootDir?: string
): CoverageSummary {
  const scopeSet = new Set(inScopeFiles.map((f) => normalizePath(f, rootDir)));
  const useScopeFilter = scopeSet.size > 0;

  const records = lcovContent.split(/end_of_record\s*/);
  const matchedFiles: FileCoverage[] = [];
  let ignoredFilesCount = 0;

  for (const record of records) {
    const trimmed = record.trim();
    if (!trimmed) continue;

    let sf = "";
    let lf = 0;
    let lh = 0;
    let daFound = 0;
    let daHit = 0;

    for (const rawLine of trimmed.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith("SF:")) {
        sf = normalizePath(line.slice(3), rootDir);
      } else if (line.startsWith("LF:")) {
        lf = Number.parseInt(line.slice(3), 10) || 0;
      } else if (line.startsWith("LH:")) {
        lh = Number.parseInt(line.slice(3), 10) || 0;
      } else if (line.startsWith("DA:")) {
        const parts = line.slice(3).split(",");
        if (parts.length >= 2) {
          daFound += 1;
          const hits = Number.parseInt(parts[1] ?? "0", 10) || 0;
          if (hits > 0) daHit += 1;
        }
      }
    }

    if (!sf) continue;

    const linesFound = lf > 0 ? lf : daFound;
    const linesHit = lf > 0 ? lh : daHit;

    let isIncluded = false;
    if (useScopeFilter) {
      if (scopeSet.has(sf)) {
        isIncluded = true;
      } else {
        for (const scoped of scopeSet) {
          if (sf.endsWith(`/${scoped}`) || path.posix.normalize(sf) === scoped) {
            isIncluded = true;
            sf = scoped;
            break;
          }
        }
      }
    } else {
      const lower = sf.toLowerCase();
      isIncluded =
        lower.endsWith(".sol") &&
        !lower.startsWith("lib/") &&
        !lower.startsWith("test/") &&
        !lower.startsWith("tests/") &&
        !lower.startsWith("script/") &&
        !lower.includes("mock");
    }

    if (!isIncluded) {
      ignoredFilesCount += 1;
      continue;
    }

    const pct = linesFound > 0 ? (linesHit / linesFound) * 100 : 100;
    matchedFiles.push({
      file: sf,
      linesFound,
      linesHit,
      pct: Math.round(pct * 10) / 10,
    });
  }

  const totalLinesFound = matchedFiles.reduce((acc, f) => acc + f.linesFound, 0);
  const totalLinesHit = matchedFiles.reduce((acc, f) => acc + f.linesHit, 0);
  const linePct =
    totalLinesFound > 0 ? Math.round((totalLinesHit / totalLinesFound) * 1000) / 10 : 0;

  return {
    totalLinesFound,
    totalLinesHit,
    linePct,
    matchedFiles,
    ignoredFilesCount,
  };
}
