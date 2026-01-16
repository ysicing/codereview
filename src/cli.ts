#!/usr/bin/env node
/**
 * CLI interface for multi-agent code review.
 */
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { loadConfig, applyConfig } from "./config.js";
import { runReview, type ReviewRequest } from "./orchestrator.js";
import { toJson, toMarkdown, toTerminal } from "./formatters.js";

// Load and apply configuration
const config = loadConfig();
applyConfig(config);

const { values, positionals } = parseArgs({
  options: {
    help: { type: "boolean", short: "h" },
    format: { type: "string", short: "f", default: "terminal" },
    output: { type: "string", short: "o" },
    base: { type: "string", short: "b", default: "main" },
    aspects: { type: "string", short: "a" },
    lang: { type: "string", short: "l", default: "zh" },
  },
  allowPositionals: true,
});

if (values.help || positionals.length === 0) {
  console.log(`
Multi-agent Code Review CLI

Usage:
  codereview pr [--base <branch>]           Review PR diff
  codereview files <file1> [file2...]       Review specific files
  codereview dir <directory>                Review entire directory

Options:
  -f, --format <format>   Output format: json, markdown, terminal (default: terminal)
  -o, --output <file>     Output file (default: stdout)
  -b, --base <branch>     Base branch for PR diff (default: main)
  -a, --aspects <list>    Comma-separated aspects: security,performance,quality,bugs
                          (default: all)
  -l, --lang <lang>       Output language: zh, en (default: zh)
  -h, --help              Show this help

Configuration:
  1. Environment variables: ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL
  2. ~/.claude/settings.json

Examples:
  codereview pr                                    # Review PR against main
  codereview pr --base develop                     # Review PR against develop
  codereview files src/auth.ts src/api.ts          # Review specific files
  codereview dir src/ --aspects security,bugs     # Security and bug review only
  codereview pr --format json --output review.json # Save as JSON
`);
  process.exit(0);
}

const command = positionals[0];
const args = positionals.slice(1);

// Parse aspects
const aspects = values.aspects
  ? (values.aspects.split(",") as ("security" | "performance" | "quality" | "bugs")[])
  : undefined;

// Parse language
const lang = (values.lang === "en" ? "en" : "zh") as "zh" | "en";

// Build request
let request: ReviewRequest;

switch (command) {
  case "pr":
    request = {
      type: "pr",
      target: "current",
      baseBranch: values.base,
      aspects,
    };
    break;

  case "files":
  case "file":
    if (args.length === 0) {
      console.error("Error: No files specified");
      process.exit(1);
    }
    request = {
      type: "files",
      target: args.join(" "),
      aspects,
    };
    break;

  case "dir":
  case "directory":
    request = {
      type: "directory",
      target: args[0] ?? ".",
      aspects,
    };
    break;

  default:
    console.error(`Unknown command: ${command}`);
    process.exit(1);
}

// Run review
console.error("Starting multi-agent code review...");
console.error(`Aspects: ${aspects?.join(", ") ?? "all"}`);

try {
  const result = await runReview(request, resolve("."), lang);

  // Format output
  const formatters: Record<string, (r: typeof result) => string> = {
    json: toJson,
    markdown: toMarkdown,
    terminal: toTerminal,
  };

  const formatter = formatters[values.format ?? "terminal"] ?? toTerminal;
  const output = formatter(result);

  // Write output
  if (values.output) {
    writeFileSync(values.output, output);
    console.error(`Review written to ${values.output}`);
  } else {
    console.log(output);
  }

  // Exit with error if critical issues found
  const criticalCount = result.issues.filter((i) => i.severity === "CRITICAL").length;
  if (criticalCount > 0) {
    process.exit(1);
  }
} catch (error) {
  console.error("Error:", error);
  process.exit(1);
}
