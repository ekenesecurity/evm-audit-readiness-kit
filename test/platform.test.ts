import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { getSlitherInstallHint } from "../src/cli/preflight.js";
import { detectPlatform, resolveHardhatCli } from "../src/core/detector.js";
import {
  getSearchExtensions,
  isWindowsBatchShim,
  resolveHardhatInvocation,
} from "../src/core/runner.js";
import type { ToolAvailability } from "../src/core/types.js";

function emptyTools(): ToolAvailability {
  return {
    git: null,
    forge: null,
    npx: null,
    npxCliJs: null,
    hardhatCli: null,
    node: null,
    slither: null,
    slitherMutate: null,
    gambit: null,
    lintspec: null,
    aderyn: null,
    uv: null,
    pipx: null,
    python3: null,
    python: null,
    pyLauncher: null,
    cargo: null,
    cargoBinstall: null,
    brew: null,
  };
}

describe("Cross-platform OS awareness & Windows shell:false safety", () => {
  it("detects macOS, Linux, WSL, and native Windows accurately", () => {
    const mac = detectPlatform("darwin", "arm64", "24.0.0", {});
    assert.equal(mac.isMacOS, true);
    assert.equal(mac.label, "macOS (arm64)");
    assert.ok(getSlitherInstallHint(mac).includes("brew"));

    const wsl = detectPlatform("linux", "x64", "5.15.153.1-microsoft-standard-WSL2", {
      WSL_DISTRO_NAME: "Ubuntu",
    });
    assert.equal(wsl.isLinux, true);
    assert.equal(wsl.isWSL, true);
    assert.equal(wsl.label, "Linux (WSL, x64)");

    const win = detectPlatform("win32", "x64", "10.0.22631", {});
    assert.equal(win.isWindows, true);
    assert.equal(win.label, "Windows (x64)");
    assert.ok(getSlitherInstallHint(win).includes("WSL2"));
  });

  it("prioritizes .EXE ahead of .CMD/.BAT on Windows PATHEXT lookup", () => {
    const exts = getSearchExtensions("win32", ".COM;.CMD;.EXE;.BAT");
    assert.equal(exts[0], ".EXE");
    assert.deepEqual(getSearchExtensions("darwin"), [""]);
    assert.equal(isWindowsBatchShim("C:\\Program Files\\nodejs\\npx.cmd"), true);
    assert.equal(isWindowsBatchShim("C:\\Program Files\\nodejs\\node.exe"), false);
  });

  it("resolves local node_modules/hardhat CLI and avoids Windows npx.cmd shims", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "kit-hh-cli-"));
    try {
      const cliDir = path.join(tmp, "node_modules", "hardhat", "internal", "cli");
      await mkdir(cliDir, { recursive: true });
      const cliFile = path.join(cliDir, "cli.js");
      await writeFile(cliFile, "// mock hardhat cli\n", "utf8");
      await writeFile(
        path.join(tmp, "node_modules", "hardhat", "package.json"),
        JSON.stringify({ name: "hardhat", bin: { hardhat: "internal/cli/cli.js" } }),
        "utf8"
      );

      const resolved = await resolveHardhatCli(tmp);
      assert.equal(resolved, cliFile);

      const win = detectPlatform("win32", "x64", "10.0.22631", {});
      const toolsWithCli = { ...emptyTools(), hardhatCli: cliFile, npx: "C:\\nodejs\\npx.cmd" };
      const inv1 = resolveHardhatInvocation({ platform: win, tools: toolsWithCli }, ["compile"], "C:\\nodejs\\node.exe");
      assert.deepEqual(inv1, {
        bin: "C:\\nodejs\\node.exe",
        args: [cliFile, "compile"],
      });

      // If local hardhatCli is missing on Windows, never return raw npx.cmd (would throw EINVAL with shell: false)
      const toolsOnlyCmd = { ...emptyTools(), npx: "C:\\nodejs\\npx.cmd" };
      assert.equal(resolveHardhatInvocation({ platform: win, tools: toolsOnlyCmd }, ["compile"]), null);

      // With npxCliJs available, runs cleanly via node.exe
      const toolsWithNpxJs = {
        ...emptyTools(),
        npx: "C:\\nodejs\\npx.cmd",
        npxCliJs: "C:\\nodejs\\node_modules\\npm\\bin\\npx-cli.js",
      };
      const inv2 = resolveHardhatInvocation({ platform: win, tools: toolsWithNpxJs }, ["test"], "C:\\nodejs\\node.exe");
      assert.deepEqual(inv2, {
        bin: "C:\\nodejs\\node.exe",
        args: ["C:\\nodejs\\node_modules\\npm\\bin\\npx-cli.js", "hardhat", "test"],
      });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
