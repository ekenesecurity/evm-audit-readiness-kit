import { readFile } from "node:fs/promises";
import path from "node:path";
import { redactText, redactUrl } from "../redact.js";
import { fileExists, runCommand, walkFiles } from "../runner.js";
import type { CheckDetail, PillarResult, ProjectContext, RunOptions } from "../types.js";

const TESTNET_CHAIN_IDS = new Set([
  "11155111", // Sepolia
  "17000",    // Holesky
  "560048",   // Hoodi
  "84532",    // Base Sepolia
  "421614",   // Arbitrum Sepolia
  "11155420", // OP Sepolia
  "80002",    // Polygon Amoy
]);

export async function checkP07DeployAndFork(
  ctx: ProjectContext,
  opts: RunOptions,
  cachedIntakePath?: string | null
): Promise<PillarResult> {
  const checks: CheckDetail[] = [];
  const allFiles = await walkFiles(ctx.rootDir);

  // 1. Deployment scripts present (1 pt)
  const deployScripts = allFiles.filter(
    (f) =>
      /^script\/.*\.s\.sol$/i.test(f) ||
      /^ignition\/modules\/.+\.(ts|js)$/i.test(f) ||
      /^deploy\/.+\.(ts|js)$/i.test(f) ||
      /^scripts\/.*deploy.*\.(ts|js)$/i.test(f)
  );

  if (deployScripts.length > 0) {
    checks.push({
      id: "P07.scripts",
      label: "Deployment scripts present",
      status: "PASS",
      score: 1,
      maxScore: 1,
      summary: `${deployScripts.length} deployment script(s) found (${deployScripts[0]})`,
    });
  } else {
    checks.push({
      id: "P07.scripts",
      label: "Deployment scripts present",
      status: "FAIL",
      score: 0,
      maxScore: 1,
      summary: "No deployment scripts found (script/*.s.sol, ignition/modules/*, or deploy/*)",
    });
  }

  // 2. Testnet deployment evidence OR passing mainnet-fork check (3 pts)
  const broadcastTestnet = allFiles.find((f) => {
    const m = f.match(/^broadcast\/[^/]+\/(\d+)\/run-latest\.json$/);
    return Boolean(m?.[1] && TESTNET_CHAIN_IDS.has(m[1]));
  });

  let documentedTestnetAddress = false;
  for (const docRel of [...(cachedIntakePath ? [cachedIntakePath] : []), "audit-readiness/AUDIT-INTAKE.md", "README.md", "DEPLOYMENTS.md", "docs/DEPLOYMENTS.md", "AUDIT-INTAKE.md"]) {
    const abs = path.join(ctx.rootDir, docRel);
    if (await fileExists(abs)) {
      const content = await readFile(abs, "utf8");
      if (
        /(sepolia|holesky|hoodi|testnet)/i.test(content) &&
        /\b0x[a-fA-F0-9]{40}\b/.test(content) &&
        !/\bTODO:/i.test(content)
      ) {
        documentedTestnetAddress = true;
        break;
      }
    }
  }

  if (opts.forkUrl && !opts.fastOnly && ctx.hasFoundry && ctx.tools.forge) {
    const safeUrlLabel = redactUrl(opts.forkUrl);
    if (ctx.hasForkTests) {
      opts.onPhase?.(`P07: Running Foundry fork tests against ${safeUrlLabel}...`);
      const res = await runCommand(
        ctx.tools.forge,
        ["test", "--match-test", "testFork|Fork", "--fork-url", opts.forkUrl],
        { cwd: ctx.rootDir, stream: opts.streamOutput && opts.verbose }
      );
      if (res.exitCode === 0) {
        checks.push({
          id: "P07.forkOrTestnet",
          label: "Testnet deployment or mainnet-fork verification",
          status: "PASS",
          score: 3,
          maxScore: 3,
          summary: `Mainnet-fork test suite passed against ${safeUrlLabel}`,
        });
      } else {
        checks.push({
          id: "P07.forkOrTestnet",
          label: "Testnet deployment or mainnet-fork verification",
          status: "FAIL",
          score: 0,
          maxScore: 3,
          summary: `Mainnet-fork test suite failed against ${safeUrlLabel}`,
          details: redactText(res.combined, opts.forkUrl)
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(-10),
        });
      }
    } else if (deployScripts[0]?.endsWith(".s.sol")) {
      const firstScript = deployScripts[0];
      opts.onPhase?.(`P07: Running forge script dry-run (${firstScript}) against ${safeUrlLabel}...`);
      const res = await runCommand(
        ctx.tools.forge,
        ["script", firstScript, "--fork-url", opts.forkUrl],
        { cwd: ctx.rootDir, stream: opts.streamOutput && opts.verbose }
      );
      if (res.exitCode === 0) {
        checks.push({
          id: "P07.forkOrTestnet",
          label: "Testnet deployment or mainnet-fork verification",
          status: "PASS",
          score: 3,
          maxScore: 3,
          summary: `forge script dry-run (${firstScript}) passed against ${safeUrlLabel}`,
        });
      } else {
        checks.push({
          id: "P07.forkOrTestnet",
          label: "Testnet deployment or mainnet-fork verification",
          status: "FAIL",
          score: 0,
          maxScore: 3,
          summary: `forge script dry-run failed against ${safeUrlLabel}`,
          details: redactText(res.combined, opts.forkUrl)
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(-10),
        });
      }
    }
  } else if (broadcastTestnet || documentedTestnetAddress) {
    checks.push({
      id: "P07.forkOrTestnet",
      label: "Testnet deployment or mainnet-fork verification",
      status: "PASS",
      score: 3,
      maxScore: 3,
      summary: broadcastTestnet
        ? `Testnet broadcast artifact verified (${broadcastTestnet})`
        : "Testnet deployment address(es) documented",
    });
  } else if (ctx.hasForkTests) {
    checks.push({
      id: "P07.forkOrTestnet",
      label: "Testnet deployment or mainnet-fork verification",
      status: "SKIP",
      score: 0,
      maxScore: 3,
      summary: "Fork check: 0/3 — skipped (no RPC URL provided)",
      skipReason: "no RPC URL provided (pass --fork-url or supply in Phase 0)",
    });
  } else {
    checks.push({
      id: "P07.forkOrTestnet",
      label: "Testnet deployment or mainnet-fork verification",
      status: "FAIL",
      score: 0,
      maxScore: 3,
      summary: "No testnet deployment evidence or mainnet-fork tests found",
    });
  }

  // 3. Audit intake dossier (1 pt)
  let intakeFile: string | null = null;
  for (const candidate of [...(cachedIntakePath ? [cachedIntakePath] : []), "audit-readiness/AUDIT-INTAKE.md", "AUDIT-INTAKE.md", "docs/AUDIT-INTAKE.md", "docs/intake.md", "INTAKE.md"]) {
    if (await fileExists(path.join(ctx.rootDir, candidate))) {
      intakeFile = candidate;
      break;
    }
  }

  if (!intakeFile) {
    checks.push({
      id: "P07.intake",
      label: "Tailored audit intake dossier",
      status: "FAIL",
      score: 0,
      maxScore: 1,
      summary: "AUDIT-INTAKE.md (or docs/intake.md) missing",
    });
  } else {
    const content = await readFile(path.join(ctx.rootDir, intakeFile), "utf8");
    const hasTodo = /\bTODO:/i.test(content);
    const words = content.trim().split(/\s+/).filter(Boolean).length;
    if (hasTodo || words < 80) {
      checks.push({
        id: "P07.intake",
        label: "Tailored audit intake dossier",
        status: "FAIL",
        score: 0,
        maxScore: 1,
        summary: `${intakeFile} is an unfilled stub (${words} words${hasTodo ? ", contains TODO:" : ""})`,
      });
    } else {
      checks.push({
        id: "P07.intake",
        label: "Tailored audit intake dossier",
        status: "PASS",
        score: 1,
        maxScore: 1,
        summary: `Audit intake dossier present (${intakeFile})`,
      });
    }
  }

  const score = checks.reduce((s, c) => s + c.score, 0);
  const maxScore = 5;
  const status: PillarResult["status"] = checks.some((c) => c.status === "FAIL")
    ? "FAIL"
    : checks.some((c) => c.status === "SKIP")
      ? "SKIP"
      : checks.some((c) => c.status === "WARN")
        ? "WARN"
        : "PASS";

  const summary =
    status === "PASS"
      ? "Deployment scripts, fork/testnet verification, and intake dossier verified"
      : checks.find((c) => c.status !== "PASS")?.summary ?? "Deployment/intake gaps found";

  return {
    id: "P07",
    name: "Deployment & Fork Check",
    status,
    score,
    maxScore,
    summary,
    checks,
  };
}
