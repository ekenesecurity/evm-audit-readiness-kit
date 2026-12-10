import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { checkP01Scope } from "../src/core/checks/p01-scope.js";
import { parseScope } from "../src/core/scope.js";

describe("SCOPE.md parser and P01 checks", () => {
  it("parses valid SCOPE.md and verifies all in-scope contracts exist", async () => {
    const fixture = path.resolve("test/fixtures/foundry-ready");
    const scope = await parseScope(fixture, null);
    assert.equal(scope.exists, true);
    assert.equal(scope.hasTodoPlaceholders, false);
    assert.equal(scope.commitSha, "0123456789abcdef0123456789abcdef01234567");
    assert.deepEqual(scope.existingInScopeFiles, ["src/Vault.sol"]);
    assert.equal(scope.missingInScopeFiles.length, 0);
    assert.equal(scope.prohibitedInScope.length, 0);
    assert.equal(scope.libInOutOfScope, true);
    assert.equal(scope.testInOutOfScope, true);

    const p01 = checkP01Scope(scope);
    assert.equal(p01.id, "P01");
    assert.equal(p01.score, 13);
  });

  it("detects prohibited lib/ and test/ files leaked into In-Scope", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "kit-scope-test-"));
    try {
      await mkdir(path.join(tmp, "src"), { recursive: true });
      await mkdir(path.join(tmp, "lib"), { recursive: true });
      await writeFile(path.join(tmp, "src/Core.sol"), "pragma solidity 0.8.28;", "utf8");
      await writeFile(path.join(tmp, "lib/Dep.sol"), "pragma solidity 0.8.28;", "utf8");
      await writeFile(
        path.join(tmp, "SCOPE.md"),
        `# Scope\nCommit: 1111111111111111111111111111111111111111\n\n## In-Scope\n- src/Core.sol\n- lib/Dep.sol\n\n## Out-of-Scope\n- test/\n`,
        "utf8"
      );

      const scope = await parseScope(tmp, null);
      assert.deepEqual(scope.prohibitedInScope, ["lib/Dep.sol"]);
      const p01 = checkP01Scope(scope);
      const hygiene = p01.checks.find((c) => c.id === "P01.hygiene");
      assert.equal(hygiene?.status, "FAIL");
      assert.equal(hygiene?.score, 0);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("flags missing SCOPE.md as FAIL", async () => {
    const fixture = path.resolve("test/fixtures/foundry-gaps");
    const scope = await parseScope(fixture, null);
    assert.equal(scope.exists, false);
    const p01 = checkP01Scope(scope);
    assert.equal(p01.status, "FAIL");
    assert.equal(p01.score, 0);
  });
});
