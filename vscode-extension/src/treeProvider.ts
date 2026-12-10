import * as vscode from "vscode";
import type { CheckDetail, CheckStatus, PillarResult, ReadinessReport } from "../../src/core/types.js";

function iconForStatus(status: CheckStatus): vscode.ThemeIcon {
  switch (status) {
    case "PASS":
      return new vscode.ThemeIcon("pass", new vscode.ThemeColor("testing.iconPassed"));
    case "WARN":
      return new vscode.ThemeIcon("warning", new vscode.ThemeColor("problemsWarningIcon.foreground"));
    case "FAIL":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
    case "SKIP":
      return new vscode.ThemeIcon("circle-slash", new vscode.ThemeColor("testing.iconSkipped"));
  }
}

export class ReadinessNode extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly nodeType: "summary" | "pillar" | "check",
    public readonly pillar?: PillarResult,
    public readonly check?: CheckDetail
  ) {
    super(label, collapsibleState);
    if (nodeType === "pillar" && pillar) {
      this.contextValue = "pillar";
      this.description = `${pillar.score}/${pillar.maxScore}`;
      this.iconPath = iconForStatus(pillar.status);
      this.tooltip = `${pillar.id} ${pillar.name} (${pillar.status})\n${pillar.summary}`;
    } else if (nodeType === "check" && check) {
      this.contextValue = "check";
      this.description = `${check.score}/${check.maxScore}`;
      this.iconPath = iconForStatus(check.status);
      const detailLines = check.details?.length ? `\n\n${check.details.join("\n")}` : "";
      const skipLine = check.skipReason ? `\nReason: ${check.skipReason}` : "";
      this.tooltip = `${check.label} (${check.status})\n${check.summary}${skipLine}${detailLines}`;
    } else {
      this.contextValue = "summary";
      this.iconPath = new vscode.ThemeIcon("shield");
    }
  }
}

export class AuditReadinessTreeProvider implements vscode.TreeDataProvider<ReadinessNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<ReadinessNode | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private report: ReadinessReport | null = null;

  updateReport(report: ReadinessReport): void {
    this.report = report;
    this._onDidChangeTreeData.fire();
  }

  getReport(): ReadinessReport | null {
    return this.report;
  }

  getTreeItem(element: ReadinessNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: ReadinessNode): ReadinessNode[] {
    if (!this.report) {
      return [
        new ReadinessNode(
          "Click Refresh (fast) or Play (full) to score repo",
          vscode.TreeItemCollapsibleState.None,
          "summary"
        ),
      ];
    }

    if (!element) {
      const summaryNode = new ReadinessNode(
        `Readiness: ${this.report.score}/${this.report.maxScore} (${this.report.verifiedChecks}/${this.report.totalChecks} verified)`,
        vscode.TreeItemCollapsibleState.None,
        "summary"
      );
      const pillarNodes = this.report.pillars.map(
        (p) =>
          new ReadinessNode(
            `${p.id}  ${p.name}`,
            vscode.TreeItemCollapsibleState.Collapsed,
            "pillar",
            p
          )
      );
      return [summaryNode, ...pillarNodes];
    }

    if (element.nodeType === "pillar" && element.pillar) {
      return element.pillar.checks.map(
        (chk) =>
          new ReadinessNode(
            `${chk.label}: ${chk.summary}`,
            vscode.TreeItemCollapsibleState.None,
            "check",
            element.pillar,
            chk
          )
      );
    }

    return [];
  }
}
