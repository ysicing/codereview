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

  // Statistics
  if (result.statistics) {
    lines.push("## Statistics", "");
    lines.push(`- Total: ${result.statistics.total}`);
    lines.push(`- Critical: ${result.statistics.critical}`);
    lines.push(`- High: ${result.statistics.high}`);
    lines.push(`- Medium: ${result.statistics.medium}`);
    lines.push(`- Low: ${result.statistics.low}`);
    if (result.duration) {
      lines.push(`- Duration: ${(result.duration / 1000).toFixed(1)}s`);
    }
    if (result.usage) {
      lines.push(`- Tokens: ${result.usage.inputTokens.toLocaleString()} in + ${result.usage.outputTokens.toLocaleString()} out = ${result.usage.totalTokens.toLocaleString()} total`);
      if (result.usage.costUsd !== undefined) {
        lines.push(`- Cost: $${result.usage.costUsd.toFixed(4)}`);
      }
    }
    if (Object.keys(result.statistics.byAgent).length > 0) {
      lines.push("", "### By Agent");
      for (const [agent, count] of Object.entries(result.statistics.byAgent)) {
        lines.push(`- ${agent}: ${count} issues`);
      }
    }
    lines.push("");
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

/**
 * Format for GitHub PR comment.
 * Follows official Claude Code code-review plugin format.
 */
export function toGitHubComment(
  result: ReviewResult,
  repoInfo?: { owner: string; repo: string } | null,
  fullSha?: string
): string {
  const lines: string[] = ["## Code review", ""];

  if (result.issues.length === 0) {
    lines.push("No issues found. Checked for bugs and CLAUDE.md compliance.");
  } else {
    lines.push(`Found ${result.issues.length} issue${result.issues.length > 1 ? "s" : ""}:`, "");

    result.issues.forEach((issue, index) => {
      // Format the issue description with context
      let issueDesc = `${index + 1}. ${issue.description}`;

      // Add category/reason context
      if (issue.category) {
        issueDesc += ` (${issue.category})`;
      }
      lines.push(issueDesc);

      // Add code link if available
      if (issue.file && repoInfo && fullSha) {
        const startLine = issue.line ?? 1;
        const endLine = issue.endLine ?? (issue.line ? issue.line + 2 : 3);
        const link = `https://github.com/${repoInfo.owner}/${repoInfo.repo}/blob/${fullSha}/${issue.file}#L${startLine}-L${endLine}`;
        lines.push("", link);
      } else if (issue.file) {
        lines.push("", `File: \`${issue.file}${issue.line ? `:${issue.line}` : ""}\``);
      }

      // Add suggestion if available
      if (issue.suggestion) {
        lines.push("", `> **Suggestion:** ${issue.suggestion}`);
      }

      lines.push("");
    });
  }

  // Add signature
  lines.push("---");
  lines.push("");
  lines.push("Generated with [Claude Code](https://claude.ai/code)");
  lines.push("");
  lines.push("<sub>If this code review was useful, please react with 👍. Otherwise, react with 👎.</sub>");

  return lines.join("\n");
}
