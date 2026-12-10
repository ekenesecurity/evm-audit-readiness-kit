import path from "node:path";
import * as vscode from "vscode";
import { runInit } from "../../src/cli/init.js";
import { REPORT_FILENAME } from "../../src/core/cache.js";
import { runAuditReadiness } from "../../src/core/engine.js";
import { fileExists, findBinary } from "../../src/core/runner.js";
import { AuditReadinessTreeProvider, type ReadinessNode } from "./treeProvider.js";

function getWorkspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function getOrCreateTerminal(): vscode.Terminal {
  const existing = vscode.window.terminals.find((t) => t.name === "Prefreeze");
  return existing ?? vscode.window.createTerminal("Prefreeze");
}

async function resolveCliCommand(): Promise<string> {
  const cfg = vscode.workspace.getConfiguration("prefreeze");
  const configured = cfg.get<string>("cliCommand", "auto").trim();
  if (configured && configured.toLowerCase() !== "auto") {
    return configured;
  }
  const globalBin = await findBinary("prefreeze");
  return globalBin ? "prefreeze" : "npx prefreeze";
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new AuditReadinessTreeProvider();
  vscode.window.registerTreeDataProvider("prefreezeView", provider);

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "prefreezeView.focus";
  statusBar.text = "$(shield) Audit Ready: --/100";
  statusBar.tooltip = "Open Prefreeze (P01-P07)";
  statusBar.show();
  context.subscriptions.push(statusBar);

  const runFast = async (): Promise<void> => {
    const rootDir = getWorkspaceRoot();
    if (!rootDir) {
      void vscode.window.showWarningMessage("Open a Foundry or Hardhat workspace first.");
      return;
    }

    const minCoverage = vscode.workspace
      .getConfiguration("prefreeze")
      .get<number>("minCoverage", 85);

    const report = await runAuditReadiness({
      rootDir,
      ci: true,
      noInstall: true,
      fastOnly: true,
      minCoverage,
      noFail: true,
      verbose: false,
      skippedTools: new Set(),
      streamOutput: false,
      updateCache: true,
    });

    provider.updateReport(report);
    statusBar.text = `$(shield) Audit Ready: ${report.score}/${report.maxScore}`;
  };

  const runAllCmd = vscode.commands.registerCommand("prefreeze.runAll", async () => {
    const rootDir = getWorkspaceRoot();
    if (!rootDir) {
      void vscode.window.showWarningMessage("Open a Foundry or Hardhat workspace first.");
      return;
    }
    const cli = await resolveCliCommand();
    const term = getOrCreateTerminal();
    term.show(true);
    term.sendText(cli);
  });

  const runFastCmd = vscode.commands.registerCommand("prefreeze.runFastChecks", async () => {
    await runFast();
  });

  const runPillarCmd = vscode.commands.registerCommand(
    "prefreeze.runPillar",
    async (node?: ReadinessNode) => {
      if (!node?.pillar) return;
      const cli = await resolveCliCommand();
      const term = getOrCreateTerminal();
      term.show(true);
      term.sendText(`${cli} --pillar ${node.pillar.id}`);
    }
  );

  const openReportCmd = vscode.commands.registerCommand("prefreeze.openReport", async () => {
    const rootDir = getWorkspaceRoot();
    if (!rootDir) return;
    const reportPath = path.join(rootDir, REPORT_FILENAME);
    if (!(await fileExists(reportPath))) {
      void vscode.window.showInformationMessage(
        `${REPORT_FILENAME} not found yet. Run "Prefreeze: Run Full Check (Terminal)" first.`
      );
      return;
    }
    const uri = vscode.Uri.file(reportPath);
    await vscode.commands.executeCommand("markdown.showPreview", uri);
  });

  const initCmd = vscode.commands.registerCommand("prefreeze.initTemplates", async () => {
    const rootDir = getWorkspaceRoot();
    if (!rootDir) return;
    const res = await runInit(rootDir, { moveExistingToAuditReadiness: true });
    const parts: string[] = [];
    if (res.moved.length > 0) {
      parts.push(`Moved: ${res.moved.map((m) => `${m.from} -> ${m.to}`).join(", ")}`);
    }
    if (res.created.length > 0) {
      parts.push(`Created: ${res.created.join(", ")}`);
    }
    if (parts.length > 0) {
      void vscode.window.showInformationMessage(parts.join(" | "));
      const firstOpen = res.created[0] ?? res.moved[0]?.to;
      if (firstOpen) {
        const firstDoc = await vscode.workspace.openTextDocument(path.join(rootDir, firstOpen));
        await vscode.window.showTextDocument(firstDoc);
      }
    } else {
      void vscode.window.showInformationMessage("All audit readiness templates already exist.");
    }
    await runFast();
  });

  context.subscriptions.push(runAllCmd, runFastCmd, runPillarCmd, openReportCmd, initCmd);

  // Initial fast structure scan on activation
  void runFast();
}

export function deactivate(): void {
  // no-op
}
