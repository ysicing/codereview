/**
 * Tests for config.ts
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { applyConfig, type Config } from "./config.js";

describe("applyConfig", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Clear relevant env vars before each test
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_BASE_URL;
  });

  afterEach(() => {
    // Restore original environment
    process.env = { ...originalEnv };
  });

  it("should set ANTHROPIC_API_KEY in environment", () => {
    const config: Config = {
      apiKey: "test-api-key-123",
    };
    applyConfig(config);
    expect(process.env.ANTHROPIC_API_KEY).toBe("test-api-key-123");
  });

  it("should set ANTHROPIC_BASE_URL when provided", () => {
    const config: Config = {
      apiKey: "test-key",
      baseUrl: "https://custom-api.example.com",
    };
    applyConfig(config);
    expect(process.env.ANTHROPIC_BASE_URL).toBe("https://custom-api.example.com");
  });

  it("should not set ANTHROPIC_BASE_URL when not provided", () => {
    const config: Config = {
      apiKey: "test-key",
    };
    applyConfig(config);
    expect(process.env.ANTHROPIC_BASE_URL).toBeUndefined();
  });

  it("should override existing env vars", () => {
    process.env.ANTHROPIC_API_KEY = "old-key";
    process.env.ANTHROPIC_BASE_URL = "https://old-url.com";

    const config: Config = {
      apiKey: "new-key",
      baseUrl: "https://new-url.com",
    };
    applyConfig(config);

    expect(process.env.ANTHROPIC_API_KEY).toBe("new-key");
    expect(process.env.ANTHROPIC_BASE_URL).toBe("https://new-url.com");
  });
});

describe("Config interface", () => {
  it("should allow apiKey only", () => {
    const config: Config = {
      apiKey: "test",
    };
    expect(config.apiKey).toBe("test");
    expect(config.baseUrl).toBeUndefined();
  });

  it("should allow both apiKey and baseUrl", () => {
    const config: Config = {
      apiKey: "test",
      baseUrl: "https://api.example.com",
    };
    expect(config.apiKey).toBe("test");
    expect(config.baseUrl).toBe("https://api.example.com");
  });
});
