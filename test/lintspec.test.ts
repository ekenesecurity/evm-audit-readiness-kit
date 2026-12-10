import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatMarkdownReport, formatTerminalReport } from "../src/cli/formatters.js";
import { parseLintspecOutput } from "../src/core/checks/p05-docs-natspec.js";
import type { ReadinessReport } from "../src/core/types.js";

describe("lintspec stderr/stdout JSON parser & summary vs verbose output", () => {
  it("parses beeb/lintspec JSON emitted to stderr with diags array and relative paths", () => {
    const stderrPayload = JSON.stringify(
      [
        {
          path: "/Users/ekene/repo/src/escrow/EscrowV2.sol",
          items: [
            {
              parent: "EscrowV2",
              name: "release",
              span: { start: { line: 42 } },
              diags: [
                { message: "@notice is missing", span: { start: { line: 42 } } },
                { message: "@param id is missing", span: { start: { line: 42 } } },
              ],
            },
            {
              parent: "EscrowV2",
              name: "refund",
              span: { start: { line: 88 } },
              diags: [{ message: "@notice is missing", span: { start: { line: 88 } } }],
            },
          ],
        },
      ],
      null,
      2
    );

    const parsed = parseLintspecOutput("", stderrPayload, 1, "/Users/ekene/repo");
    assert.equal(parsed.issueCount, 3);
    assert.equal(parsed.details.length, 3);
    assert.equal(parsed.details[0], "src/escrow/EscrowV2.sol:42 EscrowV2.release: @notice is missing");
  });

  it("keeps default terminal report concise, links prefreeze-output.md, and embeds collapsible details in Markdown", () => {
    const report: ReadinessReport = {
      version: "1.0.0",
      timestamp: "2026-12-10T00:00:00.000Z",
      platform: "macOS (arm64)",
      rootDir: "/tmp/repo",
      framework: "foundry",
      score: 15,
      maxScore: 30,
      status: "FAIL",
      hardBlockerFailed: true,
      skippedCount: 0,
      verifiedChecks: 2,
      totalChecks: 2,
      pillars: [
        {
          id: "P04",
          name: "Static Analysis",
          status: "FAIL",
          score: 0,
          maxScore: 15,
          summary: "2 untriaged C/H/M finding(s) via slither",
          checks: [
            {
              id: "P04.static",
              label: "Static analysis (slither)",
              status: "FAIL",
              score: 0,
              maxScore: 15,
              summary: "2 untriaged C/H/M finding(s) via slither",
              details: [
                "[slither:HIGH] arbitrary-send-eth @ src/Escrow.sol:88",
                "[slither:HIGH] reentrancy-balance @ src/Escrow.sol:35",
              ],
            },
          ],
        },
      ],
      scope: {
        file: "audit-readiness/SCOPE.md",
        inScopeCount: 1,
        commitSha: null,
        shaMatchesHead: false,
      },
      cache: {
        file: ".prefreeze-cache.json",
        hadExistingCache: false,
        healed: [],
        locations: {
          scope: null,
          threatModel: null,
          rolesMatrix: null,
          knownIssues: null,
          auditIntake: null,
          envExample: null,
        },
      },
      missingTemplateKeys: [],
      advisoryNotes: [],
    };

    const summary = formatTerminalReport(report, {
      verbose: false,
      color: false,
      reportPath: "/tmp/repo/prefreeze-output.md",
    });
    assert.equal(summary.includes("arbitrary-send-eth"), false);
    assert.equal(summary.includes("Run with --verbose"), true);
    assert.equal(summary.includes("For a better view, see /tmp/repo/prefreeze-output.md"), true);

    const verbose = formatTerminalReport(report, { verbose: true, color: false });
    assert.equal(verbose.includes("arbitrary-send-eth"), true);
    assert.equal(verbose.includes("reentrancy-balance"), true);

    const md = formatMarkdownReport(report);
    assert.equal(md.includes("<details>"), true);
    assert.equal(md.includes("[slither:HIGH] arbitrary-send-eth @ src/Escrow.sol:88"), true);
  });
});
