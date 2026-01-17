/**
 * File filtering utilities for code review.
 * Default behavior is controlled by AI prompts - these are optional overrides.
 */

export interface FileFilter {
  include?: string[];
  exclude?: string[];
}

/**
 * Build filter instructions for the review prompt.
 * Only adds instructions if user specifies include/exclude patterns.
 */
export function buildFilterInstructions(filter: FileFilter): string {
  const lines: string[] = [];

  if (filter.include && filter.include.length > 0) {
    lines.push("ONLY REVIEW files matching these patterns:");
    for (const pattern of filter.include) {
      lines.push(`  - ${pattern}`);
    }
    lines.push("");
  }

  if (filter.exclude && filter.exclude.length > 0) {
    lines.push("ADDITIONALLY EXCLUDE files matching:");
    for (const pattern of filter.exclude) {
      lines.push(`  - ${pattern}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Parse comma-separated patterns into array.
 */
export function parsePatterns(input: string | undefined): string[] | undefined {
  if (!input?.trim()) return undefined;
  return input.split(",").map(p => p.trim()).filter(Boolean);
}
