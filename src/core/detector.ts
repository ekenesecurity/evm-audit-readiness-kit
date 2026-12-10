import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileExists, findBinary, walkFiles } from "./runner.js";
import type {
  PlatformInfo,
  ProjectContext,
  ProjectFramework,
  SupportedPlatform,
  ToolAvailability,
} from "./types.js";

const HARDHAT_CONFIGS = [
  "hardhat.config.ts",
  "hardhat.config.js",
  "hardhat.config.cjs",
  "hardhat.config.mjs",
];

export function detectPlatform(
  rawPlatform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  release: string = os.release(),
  env: NodeJS.ProcessEnv = process.env
): PlatformInfo {
  const platform: SupportedPlatform =
    rawPlatform === "darwin" || rawPlatform === "linux" || rawPlatform === "win32"
      ? rawPlatform
      : "other";
  const isMacOS = platform === "darwin";
  const isWindows = platform === "win32";
  const isLinux = platform === "linux";
  const isWSL =
    isLinux &&
    (Boolean(env["WSL_DISTRO_NAME"]) ||
      Boolean(env["WSL_INTEROP"]) ||
      release.toLowerCase().includes("microsoft"));

  let label: string;
  if (isMacOS) label = `macOS (${arch})`;
  else if (isWSL) label = `Linux (WSL, ${arch})`;
  else if (isLinux) label = `Linux (${arch})`;
  else if (isWindows) label = `Windows (${arch})`;
  else label = `${rawPlatform} (${arch})`;

  return {
    platform,
    arch,
    isMacOS,
    isLinux,
    isWindows,
    isWSL,
    label,
  };
}

/**
 * Resolves the local Hardhat JavaScript CLI entrypoint inside `node_modules/hardhat`
 * so we can run it directly with `node` (`shell: false`) on macOS, Linux, and Windows.
 */
export async function resolveHardhatCli(rootDir: string): Promise<string | null> {
  const hhDir = path.join(rootDir, "node_modules", "hardhat");
  const pkgPath = path.join(hhDir, "package.json");
  if (await fileExists(pkgPath)) {
    try {
      const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as {
        bin?: string | Record<string, string>;
      };
      const binRel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.["hardhat"];
      if (binRel) {
        const candidate = path.resolve(hhDir, binRel);
        if (await fileExists(candidate)) return candidate;
      }
    } catch {
      // fall through to known entrypoints
    }
  }

  for (const rel of ["internal/cli/cli.js", "dist/src/cli.js", "dist/cli.js"]) {
    const candidate = path.join(hhDir, rel);
    if (await fileExists(candidate)) return candidate;
  }
  return null;
}

/**
 * Locates Node's bundled `npx-cli.js` next to `process.execPath` so Windows can invoke
 * `npx` directly via `node.exe` without launching `npx.cmd` under a shell.
 */
export async function resolveNpxCliJs(nodeExecPath: string = process.execPath): Promise<string | null> {
  const nodeDir = path.dirname(nodeExecPath);
  const candidates = [
    path.join(nodeDir, "node_modules", "npm", "bin", "npx-cli.js"),
    path.resolve(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npx-cli.js"),
  ];
  for (const c of candidates) {
    if (await fileExists(c)) return c;
  }
  return null;
}

export async function detectTools(rootDir?: string): Promise<ToolAvailability> {
  const [
    git,
    forge,
    npx,
    npxCliJs,
    hardhatCli,
    node,
    slither,
    slitherMutate,
    gambit,
    lintspec,
    aderyn,
    uv,
    pipx,
    python3,
    python,
    pyLauncher,
    cargo,
    cargoBinstall,
    brew,
  ] = await Promise.all([
    findBinary("git"),
    findBinary("forge"),
    findBinary("npx"),
    resolveNpxCliJs(),
    rootDir ? resolveHardhatCli(rootDir) : Promise.resolve(null),
    findBinary("node"),
    findBinary("slither"),
    findBinary("slither-mutate"),
    findBinary("gambit"),
    findBinary("lintspec"),
    findBinary("aderyn"),
    findBinary("uv"),
    findBinary("pipx"),
    findBinary("python3"),
    findBinary("python"),
    findBinary("py"),
    findBinary("cargo"),
    findBinary("cargo-binstall"),
    findBinary("brew"),
  ]);

  return {
    git,
    forge,
    npx,
    npxCliJs,
    hardhatCli,
    node,
    slither,
    slitherMutate,
    gambit,
    lintspec,
    aderyn,
    uv,
    pipx,
    python3,
    python,
    pyLauncher,
    cargo,
    cargoBinstall,
    brew,
  };
}

export async function detectForkTests(rootDir: string): Promise<boolean> {
  const allFiles = await walkFiles(rootDir);
  const candidateFiles = allFiles.filter(
    (f) =>
      f.startsWith("test/") ||
      f.startsWith("tests/") ||
      f.startsWith("script/") ||
      f.startsWith("scripts/") ||
      HARDHAT_CONFIGS.includes(f)
  );

  for (const rel of candidateFiles) {
    if (!/\.(sol|ts|js|cjs|mjs)$/i.test(rel)) continue;
    try {
      const content = await readFile(path.join(rootDir, rel), "utf8");
      if (
        /\bvm\.create(Select)?Fork\b/.test(content) ||
        /\bforking\s*:\s*\{/.test(content) ||
        /function\s+testFork/i.test(content)
      ) {
        return true;
      }
    } catch {
      // ignore unreadable files
    }
  }
  return false;
}

export async function detectProject(rootDir: string): Promise<ProjectContext> {
  const platform = detectPlatform();
  const hasFoundry = await fileExists(path.join(rootDir, "foundry.toml"));
  let hasHardhat = false;
  for (const cfg of HARDHAT_CONFIGS) {
    if (await fileExists(path.join(rootDir, cfg))) {
      hasHardhat = true;
      break;
    }
  }

  let framework: ProjectFramework = "unknown";
  if (hasFoundry && hasHardhat) framework = "hybrid";
  else if (hasFoundry) framework = "foundry";
  else if (hasHardhat) framework = "hardhat";

  const [tools, hasForkTests, hasGambitConf] = await Promise.all([
    detectTools(rootDir),
    detectForkTests(rootDir),
    fileExists(path.join(rootDir, "gambit_conf.json")),
  ]);

  return {
    rootDir,
    platform,
    framework,
    hasFoundry,
    hasHardhat,
    hasForkTests,
    hasGambitConf,
    tools,
  };
}
