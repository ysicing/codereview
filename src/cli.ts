#!/usr/bin/env node
/**
 * CLI interface for multi-agent code review.
 */
import { parseArgs } from "node:util";
import { resolve, dirname } from "node:path";
import { writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig, applyConfig } from "./config.js";
import { runReview, type ReviewRequest } from "./orchestrator.js";
import { toJson, toMarkdown, toTerminal, toGitHubComment } from "./formatters.js";
import { parsePatterns } from "./filters.js";
import {
  isGhAvailable,
  getCurrentPR,
  getPRFromUrl,
  checkPREligibility,
  postPRComment,
  discoverClaudeMdFiles,
  getRepoInfo,
  getFullSHA,
} from "./github.js";

// Get version from package.json
const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(__dirname, "../package.json"), "utf-8"));
const VERSION = pkg.version;

// Load and apply configuration
const config = loadConfig();
applyConfig(config);

const { values, positionals } = parseArgs({
  options: {
    help: { type: "boolean", short: "h" },
    format: { type: "string", short: "f", default: "terminal" },
    output: { type: "string", short: "o" },
    save: { type: "string", short: "s" },
    base: { type: "string", short: "b", default: "main" },
    aspects: { type: "string", short: "a" },
    lang: { type: "string", short: "l", default: "zh" },
    include: { type: "string", short: "i" },
    exclude: { type: "string", short: "e" },
    verbose: { type: "boolean", short: "v", default: false },
    version: { type: "boolean", short: "V", default: false },
    comment: { type: "boolean", short: "c", default: false },
    force: { type: "boolean", default: false },
    "default-sonnet-model": { type: "boolean", default: false },
    unified: { type: "boolean", default: false },
    url: { type: "string", short: "u" },
  },
  allowPositionals: true,
});

if (values.version) {
  console.log(`codereview v${VERSION}`);
  process.exit(0);
}

if (values.help || positionals.length === 0) {
  console.log(`
Multi-agent Code Review CLI

Usage:
  codereview pr [--base <branch>]           Review PR diff
  codereview pr --url <url>                  Review PR from GitHub URL
  codereview files <file1> [file2...]       Review specific files
  codereview dir <directory>                Review entire directory

Options:
  -f, --format <format>   Output format: json, markdown, terminal (default: terminal)
  -o, --output <file>     Output file only (no terminal output)
  -s, --save <file>       Save to file while also showing terminal output
  -b, --base <branch>     Base branch for PR diff (default: main)
  -u, --url <url>         GitHub PR URL or owner/repo#number (e.g., https://github.com/owner/repo/pull/123)
  -a, --aspects <list>    Comma-separated aspects: security,performance,quality,bugs
                          (default: security,performance,quality,bugs)
  -l, --lang <lang>       Output language: zh, en (default: zh)
  -i, --include <list>    Only review files matching patterns (comma-separated globs)
  -e, --exclude <list>    Exclude files matching patterns (comma-separated globs)
  -c, --comment           Post review as GitHub PR comment (requires gh CLI)
  --force                 Skip PR eligibility check (draft, closed, already reviewed)
  --default-sonnet-model  Use Sonnet for all agents (faster, lower cost)
  --unified               Use single unified reviewer instead of multiple agents (faster)
  -v, --verbose           Show detailed progress
  -V, --version           Show version
  -h, --help              Show this help

File Filters:
  By default, only code and config files are reviewed. Binary files, images,
  fonts, lock files, and build output are automatically ignored by the AI.
  Use --include/--exclude to override if needed.

Configuration:
  1. Environment variables: ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL
  2. ~/.claude/settings.json

Examples:
  codereview pr                                    # Review PR against main
  codereview pr --base develop                     # Review PR against develop
  codereview pr --url https://github.com/owner/repo/pull/123  # Review external PR
  codereview pr --comment                          # Review and post to GitHub PR
  codereview files src/auth.ts src/api.ts          # Review specific files
  codereview dir src/ --aspects security,bugs      # Security and bug review only
  codereview pr -e "**/test/**"                    # Exclude test files
  codereview pr -s review.md                       # Terminal + save markdown
  codereview pr -o review.json -f json             # Save as JSON only
`);
  process.exit(0);
}

const command = positionals[0];
const args = positionals.slice(1);

// Parse aspects with validation
const validAspects = ["security", "performance", "quality", "bugs"] as const;
type Aspect = (typeof validAspects)[number];

const aspects: Aspect[] | undefined = values.aspects?.trim()
  ? values.aspects.split(",").filter((a): a is Aspect => {
      const trimmed = a.trim();
      const isValid = validAspects.includes(trimmed as Aspect);
      if (!isValid && trimmed) {
        console.error(`Warning: Invalid aspect '${trimmed}' ignored. Valid: ${validAspects.join(", ")}`);
      }
      return isValid;
    })
  : undefined;

// Parse language
const lang = (values.lang === "en" ? "en" : "zh") as "zh" | "en";

// Parse file filters (optional overrides)
const includePatterns = values.include ? parsePatterns(values.include) : undefined;
const excludePatterns = values.exclude ? parsePatterns(values.exclude) : undefined;

// Build request
let request: ReviewRequest;
let prNumber: number | undefined;
let prTitle: string | undefined;
let prBody: string | undefined;
let claudeMdFiles: string[] = [];
let repoInfo: { owner: string; repo: string } | null = null;
let fullSha: string = "";

switch (command) {
  case "pr": {
    // Check gh CLI availability for PR commands
    if (values.comment && !isGhAvailable()) {
      console.error("Error: --comment requires GitHub CLI (gh) to be installed and authenticated.");
      console.error("Install: https://cli.github.com/");
      process.exit(1);
    }

    // Get PR info from URL or current branch
    let pr: ReturnType<typeof getCurrentPR> = null;
    if (values.url) {
      pr = getPRFromUrl(values.url);
      if (!pr) {
        console.error(`Error: Failed to fetch PR from URL: ${values.url}`);
        console.error("Make sure the URL is valid and you have access to the repository.");
        process.exit(1);
      }
    } else {
      pr = getCurrentPR();
    }

    if (pr) {
      prNumber = pr.number;
      prTitle = pr.title;
      prBody = pr.body;
      claudeMdFiles = discoverClaudeMdFiles(pr.changedFiles);
      repoInfo = getRepoInfo();
      fullSha = getFullSHA();

      // Check PR eligibility unless --force
      if (!values.force) {
        const eligibility = checkPREligibility(pr);
        if (!eligibility.eligible) {
          console.error(`Skipping review: ${eligibility.reason}`);
          process.exit(0);
        }
      }

      console.error(`PR #${pr.number}: ${pr.title}`);
      console.error(`Base: ${pr.baseRef}, Changes: +${pr.additions}/-${pr.deletions}`);
      if (claudeMdFiles.length > 0) {
        console.error(`CLAUDE.md files: ${claudeMdFiles.join(", ")}`);
      }
    } else if (values.comment) {
      console.error("Error: --comment requires an active PR on the current branch.");
      process.exit(1);
    }

    request = {
      type: "pr",
      target: "current",
      baseBranch: values.base,
      aspects,
      prTitle,
      prBody,
      claudeMdFiles,
      include: includePatterns,
      exclude: excludePatterns,
    };
    break;
  }

  case "files":
  case "file":
    if (args.length === 0) {
      console.error("Error: No files specified");
      process.exit(1);
    }
    request = {
      type: "files",
      target: JSON.stringify(args), // Use JSON array to preserve filenames with spaces
      aspects,
      include: includePatterns,
      exclude: excludePatterns,
    };
    break;

  case "dir":
  case "directory":
    request = {
      type: "directory",
      target: args[0] ?? ".",
      aspects,
      include: includePatterns,
      exclude: excludePatterns,
    };
    break;

  default:
    console.error(`Unknown command: ${command}`);
    process.exit(1);
}

// Run review
console.error(`codereview v${VERSION}`);
console.error(`Aspects: ${aspects?.join(", ") ?? "all"}`);
if (values.unified) {
  console.error(`Mode: unified (single agent, faster)`);
} else if (values["default-sonnet-model"]) {
  console.error(`Mode: all Sonnet (faster, lower cost)`);
}

try {
  const result = await runReview(request, {
    cwd: resolve("."),
    lang,
    verbose: values.verbose,
    repoInfo: repoInfo ?? undefined,
    fullSha,
    defaultSonnetModel: values["default-sonnet-model"],
    unified: values.unified,
  });

  // Show statistics
  const stats = result.statistics;

  console.error(`\nStatistics:`);
  console.error(`  Total issues: ${stats.total}`);
  console.error(`  CRITICAL: ${stats.critical}, HIGH: ${stats.high}, MEDIUM: ${stats.medium}, LOW: ${stats.low}`);
  if (result.duration) {
    console.error(`  Duration: ${(result.duration / 1000).toFixed(1)}s`);
  }
  if (result.usage) {
    const u = result.usage;
    console.error(`  Tokens: ${u.inputTokens.toLocaleString()} in + ${u.outputTokens.toLocaleString()} out = ${u.totalTokens.toLocaleString()} total`);
    if (u.costUsd !== undefined) {
      console.error(`  Cost: $${u.costUsd.toFixed(4)}`);
    }
  }
  if (Object.keys(stats.byAgent).length > 0) {
    console.error(`  By agent:`);
    for (const [agent, count] of Object.entries(stats.byAgent)) {
      console.error(`    - ${agent}: ${count} issues`);
    }
  }
  console.error("");

  // Post to GitHub if --comment flag is set
  if (values.comment && prNumber) {
    const commentBody = toGitHubComment(result, repoInfo, fullSha);
    console.error("Posting review to GitHub PR...");
    const success = postPRComment(prNumber, commentBody);
    if (success) {
      console.error(`✓ Review posted to PR #${prNumber}`);
    } else {
      console.error("✗ Failed to post review to PR");
    }
  }

  // Format output
  const formatters: Record<string, (r: typeof result) => string> = {
    json: toJson,
    markdown: toMarkdown,
    terminal: toTerminal,
  };

  const formatter = formatters[values.format ?? "terminal"] ?? toTerminal;
  const output = formatter(result);

  // Determine save file format from extension
  const getSaveFormatter = (filename: string) => {
    if (filename.endsWith(".json")) return toJson;
    if (filename.endsWith(".md") || filename.endsWith(".markdown")) return toMarkdown;
    return toMarkdown; // default to markdown for save
  };

  // Write output
  if (values.output) {
    // -o: output to file only
    writeFileSync(values.output, output);
    console.error(`Review written to ${values.output}`);
  } else {
    // Show output (respects --format)
    console.log(output);

    // -s: also save to file
    if (values.save) {
      const saveFormatter = getSaveFormatter(values.save);
      writeFileSync(values.save, saveFormatter(result));
      console.error(`\nReview also saved to ${values.save}`);
    }
  }
  // Normal exit - review completed successfully
} catch (error) {
  if (error instanceof Error) {
    console.error("Error:", error.message);
    if (values.verbose) {
      console.error("Stack:", error.stack);
    }
  } else {
    console.error("Error:", String(error));
  }
  process.exit(1);
}
