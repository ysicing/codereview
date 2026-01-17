/**
 * Tests for formatters.ts
 */
import { describe, it, expect } from "vitest";
import { toJson, toMarkdown, toTerminal } from "./formatters.js";
import type { ReviewResult } from "./orchestrator.js";

const createMockResult = (overrides: Partial<ReviewResult> = {}): ReviewResult => ({
  summary: "Test summary",
  issues: [],
  score: 85,
  byAgent: {},
  ...overrides,
});

describe("toJson", () => {
  it("should return valid JSON string", () => {
    const result = createMockResult();
    const json = toJson(result);
    expect(() => JSON.parse(json)).not.toThrow();
    expect(JSON.parse(json)).toEqual(result);
  });

  it("should include all fields", () => {
    const result = createMockResult({
      issues: [
        {
          severity: "HIGH",
          category: "security",
          file: "test.ts",
          line: 42,
          description: "Test issue",
          suggestion: "Fix it",
          agent: "security-reviewer",
        },
      ],
    });
    const parsed = JSON.parse(toJson(result));
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.issues[0].severity).toBe("HIGH");
  });
});

describe("toMarkdown", () => {
  it("should include title", () => {
    const result = createMockResult();
    const md = toMarkdown(result);
    expect(md).toContain("# Code Review Report");
  });

  it("should include score", () => {
    const result = createMockResult({ score: 92 });
    const md = toMarkdown(result);
    expect(md).toContain("**Score: 92/100**");
  });

  it("should include summary", () => {
    const result = createMockResult({ summary: "Everything looks good" });
    const md = toMarkdown(result);
    expect(md).toContain("Everything looks good");
  });

  it("should show no issues message when empty", () => {
    const result = createMockResult({ issues: [] });
    const md = toMarkdown(result);
    expect(md).toContain("No Issues Found");
  });

  it("should group issues by severity", () => {
    const result = createMockResult({
      issues: [
        { severity: "CRITICAL", category: "bug", description: "Critical bug" },
        { severity: "HIGH", category: "security", description: "Security issue" },
        { severity: "LOW", category: "style", description: "Style issue" },
      ],
    });
    const md = toMarkdown(result);
    expect(md).toContain("### CRITICAL");
    expect(md).toContain("### HIGH");
    expect(md).toContain("### LOW");
    expect(md.indexOf("### CRITICAL")).toBeLessThan(md.indexOf("### HIGH"));
    expect(md.indexOf("### HIGH")).toBeLessThan(md.indexOf("### LOW"));
  });

  it("should include file and line info", () => {
    const result = createMockResult({
      issues: [
        {
          severity: "MEDIUM",
          category: "bug",
          file: "src/main.ts",
          line: 123,
          description: "Bug here",
        },
      ],
    });
    const md = toMarkdown(result);
    expect(md).toContain("`src/main.ts:123`");
  });

  it("should include suggestions with emoji", () => {
    const result = createMockResult({
      issues: [
        {
          severity: "MEDIUM",
          category: "bug",
          description: "Bug",
          suggestion: "Fix the bug",
        },
      ],
    });
    const md = toMarkdown(result);
    expect(md).toContain("💡 Fix the bug");
  });
});

describe("toTerminal", () => {
  it("should include title", () => {
    const result = createMockResult();
    const output = toTerminal(result);
    expect(output).toContain("Code Review Report");
  });

  it("should include score", () => {
    const result = createMockResult({ score: 75 });
    const output = toTerminal(result);
    expect(output).toContain("75/100");
  });

  it("should show no issues message when empty", () => {
    const result = createMockResult({ issues: [] });
    const output = toTerminal(result);
    expect(output).toContain("No issues found");
  });

  it("should include ANSI color codes", () => {
    const result = createMockResult({
      issues: [
        { severity: "CRITICAL", category: "bug", description: "Critical" },
      ],
    });
    const output = toTerminal(result);
    // Check for ANSI escape codes
    expect(output).toMatch(/\x1b\[\d+m/);
  });

  it("should include issue count", () => {
    const result = createMockResult({
      issues: [
        { severity: "HIGH", category: "bug", description: "Bug 1" },
        { severity: "MEDIUM", category: "bug", description: "Bug 2" },
      ],
    });
    const output = toTerminal(result);
    expect(output).toContain("Issues (2)");
  });
});
