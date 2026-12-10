import { readFile } from "node:fs/promises";
import path from "node:path";
import { CACHE_FILENAME, REPORT_FILENAME } from "./cache.js";
import { fileExists, runCommand, walkFiles } from "./runner.js";
import type { ScopeData } from "./types.js";

const PROHIBITED_PREFIXES = ["lib/", "test/", "tests/", "script/", "scripts/", "node_modules/"];

function normalizeRepoPath(raw: string): string {
  return raw
    .trim()
    .replace(/^`+|`+$/g, "")
    .replace(/^["']|["']$/g, "")
    .replace(/^\.\//, "")
    .replace(/\\/g, "/");
}

function isProhibitedPath(p: string): boolean {
  const lower = p.toLowerCase();
  if (PROHIBITED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  if (/(^|\/)(mock[^/]*|.*mock\.sol)$/i.test(lower)) {
    return true;
  }
  return false;
}

function extractSolidityPaths(lines: string[]): string[] {
  const found = new Set<string>();
  const solRegex = /(?:\.\/)?[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.*-]+)*\.sol\b/g;

  for (const line of lines) {
    const matches = line.match(solRegex);
    if (!matches) continue;
    for (const m of matches) {
      found.add(normalizeRepoPath(m));
    }
  }
  return [...found];
}

function extractOutOfScopeEntries(lines: string[]): string[] {
  const entries = new Set<string>();
  const pathRegex =
    /(?:\.\/)?(?:lib|test|tests|script|scripts|node_modules|mocks?|src|contracts)(?:\/[A-Za-z0-9_@.*-]+)*\/?/gi;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const matches = trimmed.match(pathRegex);
    if (matches) {
      for (const m of matches) {
        entries.add(normalizeRepoPath(m));
      }
    }
  }
  return [...entries];
}

export async function parseScope(
  rootDir: string,
  gitBin: string | null,
  cachedScopePath?: string | null
): Promise<ScopeData> {
  let scopeFile: string | null = null;
  const candidates = [
    ...(cachedScopePath ? [cachedScopePath] : []),
    "audit-readiness/SCOPE.md",
    "audit-readiness/scope.md",
    "SCOPE.md",
    "scope.md",
    "docs/SCOPE.md",
    "docs/scope.md",
    "security/SCOPE.md",
  ];

  for (const candidate of candidates) {
    if (await fileExists(path.join(rootDir, candidate))) {
      scopeFile = normalizeRepoPath(candidate);
      break;
    }
  }

  let isGitRepo = false;
  let headSha: string | null = null;
  let gitTreeClean = false;

  if (gitBin) {
    const rev = await runCommand(gitBin, ["rev-parse", "HEAD"], { cwd: rootDir });
    if (rev.exitCode === 0 && /^[0-9a-f]{40}$/i.test(rev.stdout.trim())) {
      isGitRepo = true;
      headSha = rev.stdout.trim().toLowerCase();
      const status = await runCommand(gitBin, ["status", "--porcelain"], { cwd: rootDir });
      // Ignore prefreeze's own cache & report files so running the tool never falsely marks the tree dirty
      const dirtyLines = status.stdout
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(
          (l) =>
            l.length > 0 &&
            !l.endsWith(` ${CACHE_FILENAME}`) &&
            !l.endsWith(` ${REPORT_FILENAME}`)
        );
      gitTreeClean = status.exitCode === 0 && dirtyLines.length === 0;
    }
  }

  if (!scopeFile) {
    return {
      filePath: null,
      exists: false,
      hasTodoPlaceholders: false,
      commitSha: null,
      headSha,
      shaMatchesHead: false,
      gitTreeClean,
      isGitRepo,
      hasInScopeSection: false,
      hasOutOfScopeSection: false,
      inScopeFiles: [],
      existingInScopeFiles: [],
      missingInScopeFiles: [],
      outOfScopeEntries: [],
      prohibitedInScope: [],
      libInOutOfScope: false,
      testInOutOfScope: false,
    };
  }

  const content = await readFile(path.join(rootDir, scopeFile), "utf8");
  const hasTodoPlaceholders = /\bTODO:/i.test(content);

  const shaMatch = content.match(/\b([0-9a-f]{40})\b/i);
  const commitSha = shaMatch?.[1]?.toLowerCase() ?? null;
  const shaMatchesHead = Boolean(commitSha && headSha && commitSha === headSha);

  const lines = content.split(/\r?\n/);
  let currentSection: "none" | "in" | "out" | "other" = "none";
  let hasInScopeSection = false;
  let hasOutOfScopeSection = false;
  const inScopeLines: string[] = [];
  const outOfScopeLines: string[] = [];

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch?.[1]) {
      const title = headingMatch[1].trim().toLowerCase();
      if (/out[\s-]*of[\s-]*scope/.test(title)) {
        currentSection = "out";
        hasOutOfScopeSection = true;
      } else if (/\bin[\s-]*scope\b/.test(title) || /\bcontracts in scope\b/.test(title)) {
        currentSection = "in";
        hasInScopeSection = true;
      } else {
        currentSection = "other";
      }
      continue;
    }

    if (currentSection === "in") inScopeLines.push(line);
    else if (currentSection === "out") outOfScopeLines.push(line);
  }

  const rawInScope = extractSolidityPaths(inScopeLines);
  const allRepoFiles = rawInScope.some((p) => p.includes("*")) ? await walkFiles(rootDir) : [];
  const expandedInScope = new Set<string>();

  for (const item of rawInScope) {
    if (item.includes("*")) {
      const regexStr =
        "^" +
        item
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\\\*\\\*/g, ".*")
          .replace(/\\\*/g, "[^/]*") +
        "$";
      const re = new RegExp(regexStr);
      for (const f of allRepoFiles) {
        if (re.test(f)) expandedInScope.add(f);
      }
    } else {
      expandedInScope.add(item);
    }
  }

  const inScopeFiles = [...expandedInScope];
  const existingInScopeFiles: string[] = [];
  const missingInScopeFiles: string[] = [];
  for (const rel of inScopeFiles) {
    if (await fileExists(path.join(rootDir, rel))) {
      existingInScopeFiles.push(rel);
    } else {
      missingInScopeFiles.push(rel);
    }
  }

  const prohibitedInScope = inScopeFiles.filter(isProhibitedPath);
  const outOfScopeEntries = extractOutOfScopeEntries(outOfScopeLines);
  const outRawLower = outOfScopeLines.join("\n").toLowerCase();
  const libInOutOfScope = /\blib\/?\b/.test(outRawLower) || /\bnode_modules\/?\b/.test(outRawLower);
  const testInOutOfScope = /\btests?\/?\b/.test(outRawLower);

  return {
    filePath: scopeFile,
    exists: content.trim().length > 0,
    hasTodoPlaceholders,
    commitSha,
    headSha,
    shaMatchesHead,
    gitTreeClean,
    isGitRepo,
    hasInScopeSection,
    hasOutOfScopeSection,
    inScopeFiles,
    existingInScopeFiles,
    missingInScopeFiles,
    outOfScopeEntries,
    prohibitedInScope,
    libInOutOfScope,
    testInOutOfScope,
  };
}
