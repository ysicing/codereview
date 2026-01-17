/**
 * Tests for github.ts
 */
import { describe, it, expect } from "vitest";
import { formatCodeLink } from "./github.js";

describe("formatCodeLink", () => {
  it("should format link with line range", () => {
    const link = formatCodeLink("owner", "repo", "abc123def456", "src/file.ts", 10, 15);
    expect(link).toBe("https://github.com/owner/repo/blob/abc123def456/src/file.ts#L10-L15");
  });

  it("should format link with single line", () => {
    const link = formatCodeLink("owner", "repo", "abc123def456", "src/file.ts", 42);
    expect(link).toBe("https://github.com/owner/repo/blob/abc123def456/src/file.ts#L42");
  });

  it("should handle nested paths", () => {
    const link = formatCodeLink("myorg", "myrepo", "sha123", "src/components/Button.tsx", 1, 10);
    expect(link).toBe("https://github.com/myorg/myrepo/blob/sha123/src/components/Button.tsx#L1-L10");
  });
});

// Note: Other github.ts functions require actual git/gh CLI and are better tested via integration tests
