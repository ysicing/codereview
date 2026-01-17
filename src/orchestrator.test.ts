/**
 * Tests for orchestrator.ts parseResult function
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseResult } from "./orchestrator.js";

describe("parseResult", () => {
  // Suppress console.error during tests
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("JSON in code block", () => {
    it("should parse JSON from markdown code block", () => {
      const text = `Here is the review result:
\`\`\`json
{
  "summary": "Code looks good",
  "issues": [],
  "score": 95
}
\`\`\``;
      const result = parseResult(text);
      expect(result.summary).toBe("Code looks good");
      expect(result.score).toBe(95);
      expect(result.issues).toEqual([]);
      expect(result.statistics.total).toBe(0);
    });

    it("should parse JSON with issues from code block", () => {
      const text = `\`\`\`json
{
  "summary": "Found issues",
  "issues": [
    {
      "severity": "HIGH",
      "category": "security",
      "description": "SQL injection",
      "agent": "security-reviewer"
    }
  ],
  "score": 60
}
\`\`\``;
      const result = parseResult(text);
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].severity).toBe("HIGH");
      expect(result.issues[0].description).toBe("SQL injection");
      expect(result.statistics.total).toBe(1);
      expect(result.statistics.high).toBe(1);
      expect(result.statistics.byAgent["security-reviewer"]).toBe(1);
    });
  });

  describe("raw JSON", () => {
    it("should parse raw JSON without code block", () => {
      const text = `{"summary": "Test", "issues": [], "score": 80}`;
      const result = parseResult(text);
      expect(result.summary).toBe("Test");
      expect(result.score).toBe(80);
    });

    it("should parse JSON with surrounding text", () => {
      const text = `Here's the result: {"summary": "Review done", "issues": [], "score": 90} End of result.`;
      const result = parseResult(text);
      expect(result.summary).toBe("Review done");
      expect(result.score).toBe(90);
    });

    it("should compute statistics from issues", () => {
      const text = `{
        "summary": "Complete review",
        "issues": [
          {"severity": "HIGH", "category": "bug", "description": "Bug 1", "agent": "bug-detector"},
          {"severity": "MEDIUM", "category": "quality", "description": "Quality 1", "agent": "quality-reviewer"}
        ],
        "score": 85
      }`;
      const result = parseResult(text);
      expect(result.statistics.total).toBe(2);
      expect(result.statistics.high).toBe(1);
      expect(result.statistics.medium).toBe(1);
      expect(result.statistics.byAgent["bug-detector"]).toBe(1);
      expect(result.statistics.byAgent["quality-reviewer"]).toBe(1);
    });
  });

  describe("fallback handling", () => {
    it("should return fallback result for invalid JSON", () => {
      const text = "This is not valid JSON at all";
      const result = parseResult(text);
      expect(result.score).toBe(0);
      expect(result.issues).toEqual([]);
      expect(result.summary).toContain("解析失败");
    });

    it("should return fallback for malformed JSON", () => {
      const text = `{"summary": "incomplete`;
      const result = parseResult(text);
      expect(result.score).toBe(0);
      expect(result.issues).toEqual([]);
    });

    it("should truncate long text in fallback summary", () => {
      const longText = "x".repeat(1000);
      const result = parseResult(longText);
      expect(result.summary.length).toBeLessThan(600); // 500 + prefix
    });
  });

  describe("edge cases", () => {
    it("should handle empty string", () => {
      const result = parseResult("");
      expect(result.score).toBe(0);
      expect(result.issues).toEqual([]);
    });

    it("should handle JSON with extra whitespace", () => {
      const text = `

        {
          "summary": "   spaced   ",
          "issues": [],
          "score": 70
        }

      `;
      const result = parseResult(text);
      expect(result.summary).toBe("   spaced   ");
      expect(result.score).toBe(70);
    });

    it("should prefer code block JSON over raw JSON", () => {
      const text = `{"summary": "raw", "issues": [], "score": 50}
\`\`\`json
{"summary": "code block", "issues": [], "score": 100}
\`\`\``;
      const result = parseResult(text);
      expect(result.summary).toBe("code block");
      expect(result.score).toBe(100);
    });
  });

  describe("balanced JSON extraction", () => {
    it("should extract balanced JSON from mixed text", () => {
      const text = `Some text before {"summary": "Found", "issues": [{"severity": "HIGH", "category": "bug", "description": "test", "agent": "bug-detector"}], "score": 70} more text after`;
      const result = parseResult(text);
      expect(result.summary).toBe("Found");
      expect(result.issues).toHaveLength(1);
      expect(result.score).toBe(70);
    });

    it("should handle JSON with nested braces in strings", () => {
      const text = `{"summary": "Test {nested} braces", "issues": [], "score": 80}`;
      const result = parseResult(text);
      expect(result.summary).toBe("Test {nested} braces");
      expect(result.score).toBe(80);
    });

    it("should handle JSON with escaped quotes", () => {
      const text = `{"summary": "Test \\"escaped\\" quotes", "issues": [], "score": 85}`;
      const result = parseResult(text);
      expect(result.summary).toBe('Test "escaped" quotes');
      expect(result.score).toBe(85);
    });

    it("should reject invalid ReviewResult structure", () => {
      // Missing required fields
      const text = `{"foo": "bar", "baz": 123}`;
      const result = parseResult(text);
      expect(result.score).toBe(0);
      expect(result.summary).toContain("解析失败");
    });

    it("should handle truncated JSON in code block gracefully", () => {
      const text = `\`\`\`json
{"summary": "Truncated`;
      const result = parseResult(text);
      expect(result.score).toBe(0);
      expect(result.issues).toEqual([]);
    });

    it("should repair truncated JSON with missing closing braces", () => {
      const text = `{"summary": "Test", "issues": [], "score": 80`;
      const result = parseResult(text);
      expect(result.summary).toBe("Test");
      expect(result.score).toBe(80);
    });

    it("should repair truncated JSON with partial string value", () => {
      const text = `{"summary": "Test summary", "issues": [{"severity": "HIGH", "category": "bug", "description": "Some desc`;
      const result = parseResult(text);
      // Should fallback since issues array is incomplete
      expect(result.issues).toEqual([]);
    });
  });
});
