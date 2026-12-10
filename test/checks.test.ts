import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runInit } from "../src/cli/init.js";
import { CACHE_FILENAME, readCache } from "../src/core/cache.js";
import { runAuditReadiness } from "../src/core/engine.js";
import { fileExists } from "../src/core/runner.js";

describe("P01-P07 fast engine checks & template validation", () => {
  it("passes all structural checks on foundry-ready fixture", async () => {
    const report = await runAuditReadiness({
      rootDir: path.resolve("test/fixtures/foundry-ready"),
      ci: true,
      noInstall: true,
      fastOnly: true,
      minCoverage: 85,
      noFail: true,
      verbose: false,
      skippedTools: new Set(),
      streamOutput: false,
      updateCache: false,
    });

    assert.equal(report.framework, "foundry");
    const p05 = report.pillars.find((p) => p.id === "P05");
    const p06 = report.pillars.find((p) => p.id === "P06");
    const p07 = report.pillars.find((p) => p.id === "P07");
    const p03a = report.pillars.find((p) => p.id === "P03a");

    assert.equal(p06?.status, "PASS");
    assert.equal(p06?.score, 10);
    assert.equal(p07?.status, "PASS");
    assert.equal(p07?.score, 5);
    assert.equal(p05?.checks.find((c) => c.id === "P05.readme")?.status, "PASS");
    assert.equal(p05?.checks.find((c) => c.id === "P05.arch")?.status, "PASS");
    assert.equal(p03a?.checks.find((c) => c.id === "P03a.hollow")?.status, "PASS");
    assert.deepEqual(report.missingTemplateKeys, []);
  });

  it("flags default Foundry README, floating pragma, hollow test, and missing threat model on foundry-gaps", async () => {
    const report = await runAuditReadiness({
      rootDir: path.resolve("test/fixtures/foundry-gaps"),
      ci: true,
      noInstall: true,
      fastOnly: true,
      minCoverage: 85,
      noFail: true,
      verbose: false,
      skippedTools: new Set(),
      streamOutput: false,
      updateCache: false,
    });

    const p01 = report.pillars.find((p) => p.id === "P01");
    const p02 = report.pillars.find((p) => p.id === "P02");
    const p03a = report.pillars.find((p) => p.id === "P03a");
    const p05 = report.pillars.find((p) => p.id === "P05");
    const p06 = report.pillars.find((p) => p.id === "P06");

    assert.equal(p01?.status, "FAIL");
    assert.equal(p02?.checks.find((c) => c.id === "P02.compiler")?.status, "FAIL");
    assert.equal(p03a?.checks.find((c) => c.id === "P03a.hollow")?.status, "FAIL");
    assert.equal(p05?.checks.find((c) => c.id === "P05.readme")?.status, "FAIL");
    assert.equal(p06?.status, "FAIL");
    assert.ok(report.missingTemplateKeys.includes("scope"));
    assert.ok(report.missingTemplateKeys.includes("threatModel"));
  });

  it("init moves existing SCOPE.md into audit-readiness/, scaffolds missing docs there, updates cache, and check flags TODO stubs", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "kit-init-test-"));
    try {
      await writeFile(path.join(tmp, "foundry.toml"), "[profile.default]\n", "utf8");
      const originalScope = "# Custom Existing Scope\n\n## In-Scope\n- src/Core.sol\n";
      await writeFile(path.join(tmp, "SCOPE.md"), originalScope, "utf8");

      const initRes = await runInit(tmp, { moveExistingToAuditReadiness: true });
      assert.equal(initRes.cachePath, CACHE_FILENAME);
      assert.deepEqual(initRes.moved, [
        { key: "scope", from: "SCOPE.md", to: "audit-readiness/SCOPE.md" },
      ]);
      assert.equal(await fileExists(path.join(tmp, "SCOPE.md")), false);
      assert.equal(
        await readFile(path.join(tmp, "audit-readiness/SCOPE.md"), "utf8"),
        originalScope
      );
      assert.ok(initRes.created.includes("audit-readiness/STRIDE-THREAT-MODEL.md"));
      assert.ok(initRes.created.includes("audit-readiness/ROLES-TRUST-MATRIX.md"));
      assert.ok(initRes.created.includes("audit-readiness/KNOWN_ISSUES.md"));
      assert.ok(initRes.created.includes("audit-readiness/AUDIT-INTAKE.md"));
      assert.ok(initRes.created.includes(".env.example"));

      const cache = await readCache(tmp);
      assert.equal(cache?.files.scope, "audit-readiness/SCOPE.md");
      assert.equal(cache?.files.threatModel, "audit-readiness/STRIDE-THREAT-MODEL.md");
      assert.equal(cache?.files.envExample, ".env.example");

      const report = await runAuditReadiness({
        rootDir: tmp,
        ci: true,
        noInstall: true,
        fastOnly: true,
        minCoverage: 85,
        noFail: true,
        verbose: false,
        skippedTools: new Set(),
        streamOutput: false,
        updateCache: true,
      });

      assert.equal(report.scope.file, "audit-readiness/SCOPE.md");
      const p06 = report.pillars.find((p) => p.id === "P06");
      assert.equal(p06?.status, "FAIL");
      assert.equal(p06?.score, 0);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
