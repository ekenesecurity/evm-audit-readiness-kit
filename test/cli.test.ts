import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { REPORT_FILENAME } from "../src/core/cache.js";
import { fileExists, runCommand } from "../src/core/runner.js";

const CLI_BIN = path.resolve("dist/cli/index.js");

describe("CLI end-to-end tests", () => {
  it("outputs valid JSON on foundry-ready with --ci --fast --no-cache --json and skips auto-report", async () => {
    const res = await runCommand(
      process.execPath,
      [
        CLI_BIN,
        "check",
        "test/fixtures/foundry-ready",
        "--ci",
        "--fast",
        "--no-cache",
        "--no-fail",
        "--json",
      ],
      { cwd: process.cwd() }
    );
    assert.equal(res.exitCode, 0, res.stderr);
    const parsed = JSON.parse(res.stdout) as { framework: string; pillars: unknown[]; score: number };
    assert.equal(parsed.framework, "foundry");
    assert.equal(parsed.pillars.length, 8);
    assert.ok(parsed.score > 0);
    assert.equal(
      await fileExists(path.resolve("test/fixtures/foundry-ready", REPORT_FILENAME)),
      false
    );
  });

  it("auto-writes and overwrites prefreeze-output.md at repo root, links it, and ignores it in P06 on rerun", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "prefreeze-cli-report-"));
    try {
      await cp(path.resolve("test/fixtures/foundry-gaps"), tmp, { recursive: true });
      const reportPath = path.join(tmp, REPORT_FILENAME);

      const run1 = await runCommand(
        process.execPath,
        [CLI_BIN, "check", tmp, "--fast", "--no-cache", "--no-fail"],
        { cwd: process.cwd() }
      );
      assert.equal(run1.exitCode, 0, run1.stderr);
      assert.equal(await fileExists(reportPath), true);
      assert.ok(run1.stdout.includes(`For a better view, see ${reportPath}`));
      const md1 = await readFile(reportPath, "utf8");
      assert.ok(md1.includes("<!-- prefreeze -->"));
      assert.ok(md1.includes("## Detailed Pillar Breakdown"));

      // Re-run on the same repo where prefreeze-output.md already exists:
      // P06 must still FAIL (never fooled by headings inside prefreeze-output.md)
      const run2 = await runCommand(
        process.execPath,
        [CLI_BIN, "check", tmp, "--fast", "--no-cache", "--no-fail", "--json"],
        { cwd: process.cwd() }
      );
      assert.equal(run2.exitCode, 0, run2.stderr);
      const parsed2 = JSON.parse(run2.stdout) as {
        pillars: Array<{ id: string; status: string; score: number }>;
      };
      const p06 = parsed2.pillars.find((p) => p.id === "P06");
      assert.equal(p06?.status, "FAIL");
      assert.equal(p06?.score, 0);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("writes both --out-json and --out-md in a single run on hardhat-basic", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "kit-cli-out-"));
    try {
      const jsonOut = path.join(tmp, "report.json");
      const mdOut = path.join(tmp, "report.md");
      const res = await runCommand(
        process.execPath,
        [
          CLI_BIN,
          "check",
          "test/fixtures/hardhat-basic",
          "--ci",
          "--fast",
          "--no-cache",
          "--no-fail",
          "--out-json",
          jsonOut,
          "--out-md",
          mdOut,
        ],
        { cwd: process.cwd() }
      );
      assert.equal(res.exitCode, 0, res.stderr);
      const md = await readFile(mdOut, "utf8");
      const js = JSON.parse(await readFile(jsonOut, "utf8")) as { framework: string };
      assert.equal(js.framework, "hardhat");
      assert.ok(md.includes("<!-- prefreeze -->"));
      assert.ok(md.includes("`hardhat`"));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("returns exit code 1 on foundry-gaps without --no-fail", async () => {
    const res = await runCommand(
      process.execPath,
      [CLI_BIN, "check", "test/fixtures/foundry-gaps", "--ci", "--fast", "--no-cache", "--json"],
      { cwd: process.cwd() }
    );
    assert.equal(res.exitCode, 1);
  });

  it("returns exit code 2 on non-EVM directory", async () => {
    const res = await runCommand(
      process.execPath,
      [CLI_BIN, "check", "src", "--ci", "--fast", "--no-cache"],
      { cwd: process.cwd() }
    );
    assert.equal(res.exitCode, 2);
  });
});
