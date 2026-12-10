import type { CheckStatus, ReadinessReport } from "../core/types.js";

function ansi(code: string, text: string, enabled: boolean): string {
  return enabled ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function iconFor(status: CheckStatus, color: boolean): string {
  switch (status) {
    case "PASS":
      return ansi("32", "✓", color);
    case "WARN":
      return ansi("33", "!", color);
    case "FAIL":
      return ansi("31", "✗", color);
    case "SKIP":
      return ansi("90", "○", color);
  }
}

function mdIcon(status: CheckStatus): string {
  switch (status) {
    case "PASS":
      return "✅ PASS";
    case "WARN":
      return "⚠️ WARN";
    case "FAIL":
      return "❌ FAIL";
    case "SKIP":
      return "⏭️ SKIP";
  }
}

export function formatTerminalReport(
  report: ReadinessReport,
  opts: { verbose: boolean; color: boolean; reportPath?: string }
): string {
  const { verbose, color, reportPath } = opts;
  const lines: string[] = [];
  const bar = "────────────────────────────────────────────────────────────";
  let hasHiddenDetails = false;

  lines.push("");
  lines.push(ansi("1", `Prefreeze Audit Readiness Report (v${report.version} · ${report.platform})`, color));
  lines.push(bar);

  for (const pillar of report.pillars) {
    const icon = iconFor(pillar.status, color);
    const idPad = pillar.id.padEnd(4, " ");
    const namePad = pillar.name.padEnd(28, " ");
    const scoreStr = `${pillar.score}/${pillar.maxScore}`.padStart(5, " ");
    const summaryText = pillar.summary ? `  (${pillar.summary})` : "";
    lines.push(`${icon} ${ansi("1", idPad, color)} ${namePad} ${scoreStr}${summaryText}`);

    if (!verbose) {
      // Summary mode: keep output crisp — show only 1-line failed/warn/skip sub-checks,
      // and hold line-level detail dumps for --verbose or prefreeze-output.md.
      const nonPassing = pillar.checks.filter((c) => c.status !== "PASS");
      if (pillar.checks.length > 1) {
        for (const chk of nonPassing) {
          const subIcon = iconFor(chk.status, color);
          lines.push(`       ${subIcon} ${chk.label} (${chk.score}/${chk.maxScore}) — ${chk.summary}`);
          if (chk.details && chk.details.length > 0) {
            hasHiddenDetails = true;
          }
        }
      } else if (pillar.checks[0]?.details && pillar.checks[0].details.length > 0) {
        hasHiddenDetails = true;
      }
      continue;
    }

    // Verbose mode: print every sub-check (including passing) and all line-level details
    for (const chk of pillar.checks) {
      const subIcon = iconFor(chk.status, color);
      lines.push(`       ${subIcon} ${chk.label} (${chk.score}/${chk.maxScore}) — ${chk.summary}`);
      if (chk.details && chk.details.length > 0) {
        for (const d of chk.details) {
          lines.push(`           • ${d}`);
        }
      }
    }
  }

  lines.push(bar);
  const scoreColor = report.score >= 85 ? "32" : report.score >= 60 ? "33" : "31";
  const skipSuffix =
    report.skippedCount > 0
      ? ` (${report.verifiedChecks}/${report.totalChecks} checks verified · ${report.skippedCount} skipped)`
      : ` (${report.verifiedChecks}/${report.totalChecks} checks verified)`;

  lines.push(
    `${ansi("1", "Readiness Score:", color)} ${ansi(scoreColor, `${report.score}/${report.maxScore}`, color)}${skipSuffix}`
  );

  if (!verbose && (hasHiddenDetails || report.status !== "PASS")) {
    lines.push(ansi("90", "Tip: Run with --verbose to stream full tool logs and line-level findings.", color));
  }

  if (report.cache.healed.length > 0) {
    const movedSummary = report.cache.healed
      .map((h) => `${h.key}: ${h.from ?? "missing"} -> ${h.to ?? "missing"}`)
      .join("; ");
    lines.push(ansi("36", `Cache updated (${report.cache.file}): ${movedSummary}`, color));
  }

  for (const note of report.advisoryNotes) {
    lines.push(ansi("90", note, color));
  }

  if (reportPath) {
    lines.push(ansi("36", `For a better view, see ${reportPath}`, color));
  }

  lines.push("");
  return lines.join("\n");
}

export function formatMarkdownReport(report: ReadinessReport): string {
  const lines: string[] = [];
  lines.push("<!-- prefreeze -->");
  lines.push(`# Prefreeze Audit Readiness Report — **${report.score}/${report.maxScore}**`);
  lines.push("");
  lines.push(
    `- **Generated:** \`${report.timestamp}\` | **Framework:** \`${report.framework}\` | **OS:** \`${report.platform}\``
  );
  lines.push(
    `- **Scope:** \`${report.scope.file ?? "missing"}\` (${report.scope.inScopeCount} in-scope contract(s)) | **Checks Verified:** ${report.verifiedChecks}/${report.totalChecks} (${report.skippedCount} skipped)`
  );
  lines.push("");
  lines.push("## Scorecard");
  lines.push("");
  lines.push("| Pillar | Status | Score | Summary |");
  lines.push("| :--- | :--- | ---: | :--- |");

  for (const p of report.pillars) {
    const safeSummary = p.summary.replace(/\|/g, "\\|");
    lines.push(`| **${p.id}** ${p.name} | ${mdIcon(p.status)} | ${p.score}/${p.maxScore} | ${safeSummary} |`);
  }

  lines.push("");
  lines.push("## Detailed Pillar Breakdown");

  for (const p of report.pillars) {
    lines.push("");
    lines.push(`### ${p.id} — ${p.name} (${p.score}/${p.maxScore} · ${mdIcon(p.status)})`);
    lines.push("");
    for (const c of p.checks) {
      lines.push(`- ${mdIcon(c.status)} **${c.label}** (${c.score}/${c.maxScore}): ${c.summary}`);
      if (c.details && c.details.length > 0) {
        lines.push("");
        lines.push(`  <details>`);
        lines.push(`  <summary>View ${c.details.length} detail item(s)</summary>`);
        lines.push("");
        for (const d of c.details) {
          lines.push(`  - \`${d.replace(/`/g, "'")}\``);
        }
        lines.push("");
        lines.push(`  </details>`);
      }
    }
  }

  if (report.advisoryNotes.length > 0) {
    lines.push("");
    lines.push("## Advisory Notes");
    lines.push("");
    for (const note of report.advisoryNotes) {
      lines.push(`> ${note}`);
    }
  }

  lines.push("");
  lines.push(
    `_Generated locally by [prefreeze](https://github.com/ekenesecurity/evm-audit-readiness-kit) v${report.version} · Built by [ekenesecurity.xyz](https://ekenesecurity.xyz) (zero telemetry, no \`.env\` access)._`
  );
  return lines.join("\n");
}
