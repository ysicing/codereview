/**
 * Output formatters for review results.
 */
import type { ReviewResult, Issue } from "./orchestrator.js";

export function toJson(result: ReviewResult): string {
  return JSON.stringify(result, null, 2);
}

export function toMarkdown(result: ReviewResult): string {
  const lines: string[] = [
    "# Code Review Report",
    "",
    `**Score: ${result.score}/100**`,
    "",
    "## Summary",
    result.summary,
    "",
  ];

  if (result.issues.length > 0) {
    lines.push("## Issues Found", "");

    // Group by severity
    const severities = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
    for (const severity of severities) {
      const issues = result.issues.filter((i) => i.severity === severity);
      if (issues.length > 0) {
        lines.push(`### ${severity}`, "");
        for (const issue of issues) {
          const loc = issue.file
            ? ` (\`${issue.file}${issue.line ? `:${issue.line}` : ""}\`)`
            : "";
          const agent = issue.agent ? ` [${issue.agent}]` : "";
          lines.push(`- **[${issue.category}]**${agent}${loc} ${issue.description}`);
          if (issue.suggestion) {
            lines.push(`  - 💡 ${issue.suggestion}`);
          }
        }
        lines.push("");
      }
    }
  } else {
    lines.push("## No Issues Found ✅");
  }

  // Agent breakdown
  if (Object.keys(result.byAgent).length > 0) {
    lines.push("## Agent Breakdown", "");
    for (const [agent, agentResult] of Object.entries(result.byAgent)) {
      lines.push(`### ${agent}`);
      lines.push(`Found ${agentResult.issues.length} issues`);
      lines.push("");
    }
  }

  return lines.join("\n");
}

export function toTerminal(result: ReviewResult): string {
  const colors = {
    CRITICAL: "\x1b[91m",
    HIGH: "\x1b[93m",
    MEDIUM: "\x1b[94m",
    LOW: "\x1b[96m",
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    green: "\x1b[92m",
  };

  const scoreColor =
    result.score >= 80
      ? colors.green
      : result.score >= 60
        ? colors.MEDIUM
        : colors.CRITICAL;

  const lines: string[] = [
    `${colors.bold}Code Review Report${colors.reset}`,
    `Score: ${scoreColor}${result.score}/100${colors.reset}`,
    "",
    `${colors.bold}Summary:${colors.reset}`,
    result.summary,
    "",
  ];

  if (result.issues.length > 0) {
    lines.push(`${colors.bold}Issues (${result.issues.length}):${colors.reset}`);
    for (const issue of result.issues) {
      const severity = issue.severity ?? "MEDIUM";
      const color = colors[severity] ?? "";
      const loc = issue.file
        ? `${issue.file}${issue.line ? `:${issue.line}` : ""}`
        : "";
      const agent = issue.agent ? `<${issue.agent}>` : "";
      lines.push(
        `  ${color}[${severity}]${colors.reset} [${issue.category}] ${agent} ${loc}`
      );
      lines.push(`    ${issue.description}`);
      if (issue.suggestion) {
        lines.push(`    ${colors.green}→ ${issue.suggestion}${colors.reset}`);
      }
    }
  } else {
    lines.push(`${colors.green}No issues found ✓${colors.reset}`);
  }

  return lines.join("\n");
}
