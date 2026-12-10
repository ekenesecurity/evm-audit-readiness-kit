export type CheckStatus = "PASS" | "WARN" | "FAIL" | "SKIP";

export type PillarId =
  | "P01"
  | "P02"
  | "P03a"
  | "P03b"
  | "P04"
  | "P05"
  | "P06"
  | "P07";

export type ProjectFramework = "foundry" | "hardhat" | "hybrid" | "unknown";

export type SupportedPlatform = "darwin" | "linux" | "win32" | "other";

export interface PlatformInfo {
  platform: SupportedPlatform;
  arch: string;
  isMacOS: boolean;
  isLinux: boolean;
  isWindows: boolean;
  isWSL: boolean;
  label: string;
}

export type TrackedDocKey =
  | "scope"
  | "threatModel"
  | "rolesMatrix"
  | "knownIssues"
  | "auditIntake"
  | "envExample";

export interface ReadinessCache {
  version: number;
  lastRun: string;
  files: Record<TrackedDocKey, string | null>;
}

export interface CacheHealEntry {
  key: TrackedDocKey;
  from: string | null;
  to: string | null;
}

export interface CacheResolution {
  cachePath: string;
  hadExistingCache: boolean;
  files: Record<TrackedDocKey, string | null>;
  healed: CacheHealEntry[];
}

export interface CheckDetail {
  id: string;
  label: string;
  status: CheckStatus;
  score: number;
  maxScore: number;
  summary: string;
  details?: string[];
  skipReason?: string;
}

export interface PillarResult {
  id: PillarId;
  name: string;
  status: CheckStatus;
  score: number;
  maxScore: number;
  summary: string;
  checks: CheckDetail[];
  advisoryNotes?: string[];
}

export interface ToolAvailability {
  git: string | null;
  forge: string | null;
  npx: string | null;
  npxCliJs: string | null;
  hardhatCli: string | null;
  node: string | null;
  slither: string | null;
  slitherMutate: string | null;
  gambit: string | null;
  lintspec: string | null;
  aderyn: string | null;
  uv: string | null;
  pipx: string | null;
  python3: string | null;
  python: string | null;
  pyLauncher: string | null;
  cargo: string | null;
  cargoBinstall: string | null;
  brew: string | null;
}

export interface ScopeData {
  filePath: string | null;
  exists: boolean;
  hasTodoPlaceholders: boolean;
  commitSha: string | null;
  headSha: string | null;
  shaMatchesHead: boolean;
  gitTreeClean: boolean;
  isGitRepo: boolean;
  hasInScopeSection: boolean;
  hasOutOfScopeSection: boolean;
  inScopeFiles: string[];
  existingInScopeFiles: string[];
  missingInScopeFiles: string[];
  outOfScopeEntries: string[];
  prohibitedInScope: string[];
  libInOutOfScope: boolean;
  testInOutOfScope: boolean;
}

export interface ProjectContext {
  rootDir: string;
  platform: PlatformInfo;
  framework: ProjectFramework;
  hasFoundry: boolean;
  hasHardhat: boolean;
  hasForkTests: boolean;
  hasGambitConf: boolean;
  tools: ToolAvailability;
}

export interface RunOptions {
  rootDir: string;
  ci: boolean;
  noInstall: boolean;
  fastOnly: boolean;
  forkUrl?: string;
  minCoverage: number;
  minScore?: number;
  noFail: boolean;
  verbose: boolean;
  pillar?: PillarId;
  skippedTools: Set<string>;
  streamOutput: boolean;
  updateCache?: boolean;
  onPhase?: (message: string) => void;
}

export interface ReadinessReport {
  version: string;
  timestamp: string;
  platform: string;
  rootDir: string;
  framework: ProjectFramework;
  score: number;
  maxScore: number;
  status: CheckStatus;
  hardBlockerFailed: boolean;
  skippedCount: number;
  verifiedChecks: number;
  totalChecks: number;
  pillars: PillarResult[];
  scope: {
    file: string | null;
    inScopeCount: number;
    commitSha: string | null;
    shaMatchesHead: boolean;
  };
  cache: {
    file: string;
    hadExistingCache: boolean;
    healed: CacheHealEntry[];
    locations: Record<TrackedDocKey, string | null>;
  };
  missingTemplateKeys: TrackedDocKey[];
  advisoryNotes: string[];
}
