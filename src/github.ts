/**
 * GitHub utilities for PR operations.
 * Uses gh CLI for GitHub interactions.
 */
import { execFileSync, spawnSync } from "node:child_process";

export interface PRInfo {
  number: number;
  title: string;
  body: string;
  state: string;
  isDraft: boolean;
  baseRef: string;
  headRef: string;
  url: string;
  additions: number;
  deletions: number;
  changedFiles: string[];
}

export interface PREligibility {
  eligible: boolean;
  reason?: string;
}

/**
 * Check if gh CLI is available and authenticated.
 */
export function isGhAvailable(): boolean {
  try {
    execFileSync("gh", ["auth", "status"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Get current PR info from the current branch.
 */
export function getCurrentPR(): PRInfo | null {
  try {
    const json = execFileSync(
      "gh",
      ["pr", "view", "--json", "number,title,body,state,isDraft,baseRefName,headRefName,url,additions,deletions,files"],
      { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }
    );
    const data = JSON.parse(json);
    return {
      number: data.number,
      title: data.title,
      body: data.body || "",
      state: data.state,
      isDraft: data.isDraft,
      baseRef: data.baseRefName,
      headRef: data.headRefName,
      url: data.url,
      additions: data.additions,
      deletions: data.deletions,
      changedFiles: data.files?.map((f: { path: string }) => f.path) || [],
    };
  } catch {
    return null;
  }
}

/**
 * Get PR info from a GitHub PR URL or owner/repo#number format.
 * @param urlOrRef - PR URL (https://github.com/owner/repo/pull/123) or owner/repo#123
 */
export function getPRFromUrl(urlOrRef: string): PRInfo | null {
  try {
    const json = execFileSync(
      "gh",
      ["pr", "view", urlOrRef, "--json", "number,title,body,state,isDraft,baseRefName,headRefName,url,additions,deletions,files"],
      { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }
    );
    const data = JSON.parse(json);
    return {
      number: data.number,
      title: data.title,
      body: data.body || "",
      state: data.state,
      isDraft: data.isDraft,
      baseRef: data.baseRefName,
      headRef: data.headRefName,
      url: data.url,
      additions: data.additions,
      deletions: data.deletions,
      changedFiles: data.files?.map((f: { path: string }) => f.path) || [],
    };
  } catch (error) {
    return null;
  }
}

/**
 * Check if Claude has already commented on this PR.
 */
export function hasClaudeComment(prNumber: number): boolean {
  try {
    const comments = execFileSync(
      "gh",
      ["pr", "view", String(prNumber), "--comments", "--json", "comments"],
      { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }
    );
    const data = JSON.parse(comments);
    // Check for comments containing Claude signature
    return data.comments?.some((c: { body: string }) =>
      c.body?.includes("Generated with [Claude Code]") ||
      (c.body?.includes("Code review") && c.body?.includes("No issues found"))
    ) || false;
  } catch {
    return false;
  }
}

/**
 * Check if PR is eligible for review.
 */
export function checkPREligibility(pr: PRInfo): PREligibility {
  // Check if closed
  if (pr.state === "CLOSED" || pr.state === "MERGED") {
    return { eligible: false, reason: `PR is ${pr.state.toLowerCase()}` };
  }

  // Check if draft
  if (pr.isDraft) {
    return { eligible: false, reason: "PR is a draft" };
  }

  // Check if trivial (very small changes)
  const totalChanges = pr.additions + pr.deletions;
  if (totalChanges <= 5 && pr.changedFiles.length === 1) {
    // Check if it's just version bump or config change
    const file = pr.changedFiles[0];
    if (file.endsWith("package.json") || file.endsWith("package-lock.json") ||
        file.endsWith(".lock") || file.endsWith("version.txt")) {
      return { eligible: false, reason: "Trivial version/config change" };
    }
  }

  // Check if already reviewed by Claude
  if (hasClaudeComment(pr.number)) {
    return { eligible: false, reason: "Already reviewed by Claude" };
  }

  return { eligible: true };
}

/**
 * Get git diff for PR.
 */
export function getPRDiff(baseBranch: string): string {
  try {
    return execFileSync("git", ["diff", `${baseBranch}...HEAD`], {
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024, // 10MB
    });
  } catch {
    return "";
  }
}

/**
 * Get full git SHA.
 */
export function getFullSHA(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).trim();
  } catch {
    return "";
  }
}

/**
 * Get repository info (owner/repo).
 */
export function getRepoInfo(): { owner: string; repo: string } | null {
  try {
    const url = execFileSync(
      "gh",
      ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"],
      { encoding: "utf-8" }
    ).trim();
    const [owner, repo] = url.split("/");
    return { owner, repo };
  } catch {
    return null;
  }
}

/**
 * Post a comment on PR using stdin for body (safe from injection).
 */
export function postPRComment(prNumber: number, body: string): boolean {
  try {
    const result = spawnSync("gh", ["pr", "comment", String(prNumber), "-F", "-"], {
      input: body,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return result.status === 0;
  } catch (error) {
    console.error("Failed to post PR comment:", error);
    return false;
  }
}

/**
 * Format code link for GitHub.
 */
export function formatCodeLink(
  owner: string,
  repo: string,
  sha: string,
  file: string,
  startLine: number,
  endLine?: number
): string {
  const lineRange = endLine ? `L${startLine}-L${endLine}` : `L${startLine}`;
  return `https://github.com/${owner}/${repo}/blob/${sha}/${file}#${lineRange}`;
}

/**
 * Discover CLAUDE.md files relevant to the PR.
 * Returns paths of CLAUDE.md files in root and modified directories.
 */
export function discoverClaudeMdFiles(changedFiles: string[]): string[] {
  const claudeMdPaths = new Set<string>();

  // Check root CLAUDE.md
  try {
    execFileSync("test", ["-f", "CLAUDE.md"], { stdio: "pipe" });
    claudeMdPaths.add("CLAUDE.md");
  } catch {
    // Root CLAUDE.md doesn't exist
  }

  // Check directories of changed files
  const directories = new Set<string>();
  for (const file of changedFiles) {
    const parts = file.split("/");
    // Build all parent paths
    for (let i = 1; i < parts.length; i++) {
      directories.add(parts.slice(0, i).join("/"));
    }
  }

  for (const dir of directories) {
    const claudeMdPath = `${dir}/CLAUDE.md`;
    try {
      execFileSync("test", ["-f", claudeMdPath], { stdio: "pipe" });
      claudeMdPaths.add(claudeMdPath);
    } catch {
      // CLAUDE.md doesn't exist in this directory
    }
  }

  return Array.from(claudeMdPaths);
}
