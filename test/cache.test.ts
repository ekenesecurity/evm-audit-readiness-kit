import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runInit } from "../src/cli/init.js";
import { readCache, resolveTrackedFiles } from "../src/core/cache.js";
import { runAuditReadiness } from "../src/core/engine.js";

describe("Self-healing readiness location cache", () => {
  it("creates cache on first run, self-heals when SCOPE.md moves elsewhere, and updates cache file", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "kit-cache-heal-"));
    try {
      await mkdir(path.join(tmp, "src"), { recursive: true });
      await writeFile(path.join(tmp, "foundry.toml"), 'solc_version = "0.8.28"\n', "utf8");
      await writeFile(path.join(tmp, "src/Vault.sol"), "pragma solidity 0.8.28;\ncontract Vault {}\n", "utf8");
      await writeFile(
        path.join(tmp, "SCOPE.md"),
        "# Scope\n0123456789abcdef0123456789abcdef01234567\n\n## In-Scope\n- src/Vault.sol\n\n## Out-of-Scope\n- lib/\n- test/\n",
        "utf8"
      );

      // Run 1: discovers root SCOPE.md and writes .prefreeze-cache.json
      const first = await resolveTrackedFiles(tmp, { updateCache: true });
      assert.equal(first.hadExistingCache, false);
      assert.equal(first.files.scope, "SCOPE.md");

      const cachedAfterRun1 = await readCache(tmp);
      assert.equal(cachedAfterRun1?.files.scope, "SCOPE.md");

      // User manually moves SCOPE.md to a custom folder
      await mkdir(path.join(tmp, "custom-security"), { recursive: true });
      await rename(path.join(tmp, "SCOPE.md"), path.join(tmp, "custom-security/SCOPE.md"));

      // Run 2: detects SCOPE.md is no longer at root, finds custom-security/SCOPE.md, and self-heals cache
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

      assert.equal(report.scope.file, "custom-security/SCOPE.md");
      assert.equal(report.cache.hadExistingCache, true);
      assert.deepEqual(report.cache.healed, [
        { key: "scope", from: "SCOPE.md", to: "custom-security/SCOPE.md" },
      ]);

      const cachedAfterRun2 = await readCache(tmp);
      assert.equal(cachedAfterRun2?.files.scope, "custom-security/SCOPE.md");
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("post-check selective init (onlyKeys) creates missing templates in audit-readiness/ without moving existing root SCOPE.md", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "kit-post-check-"));
    try {
      await writeFile(path.join(tmp, "foundry.toml"), "[profile.default]\n", "utf8");
      await writeFile(path.join(tmp, "SCOPE.md"), "# Keep at root\n", "utf8");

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

      assert.equal(report.missingTemplateKeys.includes("scope"), false);
      assert.equal(report.missingTemplateKeys.includes("threatModel"), true);

      const postInit = await runInit(tmp, {
        onlyKeys: report.missingTemplateKeys,
        moveExistingToAuditReadiness: false,
      });

      assert.equal(postInit.moved.length, 0);
      assert.ok(postInit.created.includes("audit-readiness/STRIDE-THREAT-MODEL.md"));
      assert.equal(postInit.created.includes("audit-readiness/SCOPE.md"), false);

      const cache = await readCache(tmp);
      assert.equal(cache?.files.scope, "SCOPE.md");
      assert.equal(cache?.files.threatModel, "audit-readiness/STRIDE-THREAT-MODEL.md");
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
