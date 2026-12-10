import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileExists, walkFiles } from "./runner.js";
import type { CacheHealEntry, CacheResolution, ReadinessCache, TrackedDocKey } from "./types.js";

export const AUDIT_READINESS_DIR = "audit-readiness";
export const CACHE_FILENAME = ".prefreeze-cache.json";
export const REPORT_FILENAME = "prefreeze-output.md";
export const CACHE_SCHEMA_VERSION = 1;

export const ALL_TRACKED_DOC_KEYS: TrackedDocKey[] = [
  "scope",
  "threatModel",
  "rolesMatrix",
  "knownIssues",
  "auditIntake",
  "envExample",
];

interface DocDiscoveryRule {
  preferredPaths: string[];
  filenamePattern: RegExp;
  inlineHeadingPattern?: RegExp;
  inlineBodyPattern?: RegExp;
}

const DISCOVERY_RULES: Record<TrackedDocKey, DocDiscoveryRule> = {
  scope: {
    preferredPaths: [
      "audit-readiness/SCOPE.md",
      "audit-readiness/scope.md",
      "SCOPE.md",
      "scope.md",
      "docs/SCOPE.md",
      "docs/scope.md",
      "security/SCOPE.md",
    ],
    filenamePattern: /^scope\.md$/i,
  },
  threatModel: {
    preferredPaths: [
      "audit-readiness/STRIDE-THREAT-MODEL.md",
      "audit-readiness/THREAT_MODEL.md",
      "audit-readiness/THREAT-MODEL.md",
      "STRIDE-THREAT-MODEL.md",
      "THREAT_MODEL.md",
      "THREAT-MODEL.md",
      "docs/STRIDE-THREAT-MODEL.md",
      "docs/THREAT_MODEL.md",
      "security/STRIDE-THREAT-MODEL.md",
      "security/THREAT_MODEL.md",
    ],
    filenamePattern: /(stride|threat[-_ ]?model).*\.(md|markdown|txt)$/i,
    inlineHeadingPattern: /^#{1,4}\s+.*(threat\s+model|stride)/im,
    inlineBodyPattern:
      /(spoofing|tampering|repudiation|information disclosure|denial of service|elevation of privilege|attack vector)/i,
  },
  rolesMatrix: {
    preferredPaths: [
      "audit-readiness/ROLES-TRUST-MATRIX.md",
      "audit-readiness/TRUST_MODEL.md",
      "audit-readiness/ROLES.md",
      "ROLES-TRUST-MATRIX.md",
      "TRUST_MODEL.md",
      "docs/ROLES-TRUST-MATRIX.md",
      "docs/TRUST_MODEL.md",
      "security/ROLES-TRUST-MATRIX.md",
    ],
    filenamePattern: /(roles|trust[-_ ]?matrix|trust[-_ ]?model|access[-_ ]?control).*\.(md|markdown|txt)$/i,
    inlineHeadingPattern:
      /^#{1,4}\s+.*(roles|trust\s+matrix|trust\s+assumptions|access\s+control|privileged)/im,
    inlineBodyPattern: /\|.+\|/,
  },
  knownIssues: {
    preferredPaths: [
      "audit-readiness/KNOWN_ISSUES.md",
      "audit-readiness/KNOWN-ISSUES.md",
      "KNOWN_ISSUES.md",
      "KNOWN-ISSUES.md",
      "docs/KNOWN_ISSUES.md",
      "security/KNOWN_ISSUES.md",
    ],
    filenamePattern: /known[-_ ]?issues.*\.(md|markdown|txt)$/i,
    inlineHeadingPattern: /^#{1,4}\s+.*known\s+issues/im,
  },
  auditIntake: {
    preferredPaths: [
      "audit-readiness/AUDIT-INTAKE.md",
      "audit-readiness/INTAKE.md",
      "AUDIT-INTAKE.md",
      "INTAKE.md",
      "docs/AUDIT-INTAKE.md",
      "docs/intake.md",
      "security/AUDIT-INTAKE.md",
    ],
    filenamePattern: /(audit[-_ ]?intake|intake)\.(md|markdown|txt)$/i,
  },
  envExample: {
    preferredPaths: [".env.example"],
    filenamePattern: /^\.env\.example$/i,
  },
};

function emptyFilesMap(): Record<TrackedDocKey, string | null> {
  return {
    scope: null,
    threatModel: null,
    rolesMatrix: null,
    knownIssues: null,
    auditIntake: null,
    envExample: null,
  };
}

function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * Returns true if the file is a standalone readiness file (not a shared doc like README.md)
 * that can safely be moved into `audit-readiness/` during `init`.
 */
export function isStandaloneMovableFile(key: TrackedDocKey, relPath: string): boolean {
  if (key === "envExample") return false;
  const base = path.posix.basename(normalizeRelPath(relPath));
  if (/^readme\.md$/i.test(base)) return false;
  return DISCOVERY_RULES[key].filenamePattern.test(base);
}

export async function readCache(rootDir: string): Promise<ReadinessCache | null> {
  const abs = path.join(rootDir, CACHE_FILENAME);
  if (!(await fileExists(abs))) return null;
  try {
    const raw = await readFile(abs, "utf8");
    const parsed = JSON.parse(raw) as Partial<ReadinessCache>;
    if (!parsed || typeof parsed !== "object" || !parsed.files || typeof parsed.files !== "object") {
      return null;
    }
    const files = emptyFilesMap();
    for (const key of ALL_TRACKED_DOC_KEYS) {
      const val = (parsed.files as Record<string, unknown>)[key];
      files[key] = typeof val === "string" && val.trim().length > 0 ? normalizeRelPath(val) : null;
    }
    return {
      version: typeof parsed.version === "number" ? parsed.version : CACHE_SCHEMA_VERSION,
      lastRun: typeof parsed.lastRun === "string" ? parsed.lastRun : new Date().toISOString(),
      files,
    };
  } catch {
    return null;
  }
}

export async function writeCache(
  rootDir: string,
  files: Record<TrackedDocKey, string | null>
): Promise<string> {
  const abs = path.join(rootDir, CACHE_FILENAME);
  const payload: ReadinessCache = {
    version: CACHE_SCHEMA_VERSION,
    lastRun: new Date().toISOString(),
    files: { ...files },
  };
  await writeFile(abs, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return CACHE_FILENAME;
}

/**
 * Searches the repository for a tracked readiness document:
 * 1) Preferred paths (`audit-readiness/` first, then root, `docs/`, `security/`)
 * 2) Arbitrary repo subfolder match by filename (excluding `lib/`, `test/`, `tests/`)
 * 3) Inline section fallback (e.g. `## Threat Model` inside `README.md`) when applicable
 */
export async function findDocLocation(
  rootDir: string,
  key: TrackedDocKey,
  allRepoFiles?: string[]
): Promise<string | null> {
  const rule = DISCOVERY_RULES[key];

  // 1. Fast preferred-path lookup
  for (const candidate of rule.preferredPaths) {
    if (await fileExists(path.join(rootDir, candidate))) {
      return normalizeRelPath(candidate);
    }
  }

  // 2. Full repo filename scan (catches user-moved files in custom directories)
  const files = allRepoFiles ?? (await walkFiles(rootDir));
  const searchable = files.filter((f) => {
    const lower = f.toLowerCase();
    return (
      !lower.startsWith("lib/") &&
      !lower.startsWith("test/") &&
      !lower.startsWith("tests/") &&
      !lower.startsWith("broadcast/")
    );
  });

  // Prioritize audit-readiness/ -> root -> docs/ -> security/ -> audit/ -> other
  const scoredMatches = searchable
    .filter((f) => rule.filenamePattern.test(path.posix.basename(f)))
    .sort((a, b) => {
      const rank = (p: string): number => {
        const l = p.toLowerCase();
        if (l.startsWith(`${AUDIT_READINESS_DIR}/`)) return 0;
        if (!l.includes("/")) return 1;
        if (l.startsWith("docs/")) return 2;
        if (l.startsWith("security/") || l.startsWith("audit/")) return 3;
        return 4;
      };
      return rank(a) - rank(b) || a.localeCompare(b);
    });

  if (scoredMatches[0]) {
    return normalizeRelPath(scoredMatches[0]);
  }

  // 3. Inline Markdown heading fallback (README.md or docs/*.md)
  if (rule.inlineHeadingPattern) {
    const mdCandidates = searchable.filter((f) => {
      const l = f.toLowerCase();
      return (
        /\.(md|markdown)$/i.test(l) &&
        (!l.includes("/") ||
          l.startsWith(`${AUDIT_READINESS_DIR}/`) ||
          l.startsWith("docs/") ||
          l.startsWith("security/") ||
          l.startsWith("audit/"))
      );
    });

    for (const rel of mdCandidates) {
      try {
        const content = await readFile(path.join(rootDir, rel), "utf8");
        if (
          rule.inlineHeadingPattern.test(content) &&
          (!rule.inlineBodyPattern || rule.inlineBodyPattern.test(content))
        ) {
          return normalizeRelPath(rel);
        }
      } catch {
        // ignore unreadable files
      }
    }
  }

  return null;
}

/**
 * Loads `.prefreeze-cache.json` (if present), verifies every cached location
 * still exists on disk, self-heals any moved/missing files by scanning the repo,
 * and persists the updated cache when `updateCache` is true.
 */
export async function resolveTrackedFiles(
  rootDir: string,
  options: { updateCache?: boolean } = {}
): Promise<CacheResolution> {
  const existing = await readCache(rootDir);
  const hadExistingCache = existing !== null;
  const resolved = emptyFilesMap();
  const healed: CacheHealEntry[] = [];
  let cachedWalk: string[] | undefined;

  const getAllFiles = async (): Promise<string[]> => {
    if (!cachedWalk) {
      cachedWalk = await walkFiles(rootDir);
    }
    return cachedWalk;
  };

  for (const key of ALL_TRACKED_DOC_KEYS) {
    const cachedRel = existing?.files[key] ?? null;

    if (cachedRel) {
      const abs = path.join(rootDir, cachedRel);
      if (await fileExists(abs)) {
        // Fast cache hit: file is still at cached path
        resolved[key] = cachedRel;
        continue;
      }

      // Stale cache entry: file was moved or deleted -> scan repo to self-heal
      const relocated = await findDocLocation(rootDir, key, await getAllFiles());
      resolved[key] = relocated;
      healed.push({ key, from: cachedRel, to: relocated });
    } else {
      // No cached location yet (first run or previously missing) -> discover now
      const discovered = await findDocLocation(rootDir, key, await getAllFiles());
      resolved[key] = discovered;
      if (hadExistingCache && discovered !== null) {
        healed.push({ key, from: null, to: discovered });
      }
    }
  }

  if (options.updateCache !== false) {
    await writeCache(rootDir, resolved);
  }

  return {
    cachePath: CACHE_FILENAME,
    hadExistingCache,
    files: resolved,
    healed,
  };
}
