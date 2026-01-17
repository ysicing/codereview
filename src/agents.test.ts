/**
 * Tests for agents.ts
 */
import { describe, it, expect } from "vitest";
import { MODEL_NAMES, subAgents, type AgentDefinition } from "./agents.js";

describe("MODEL_NAMES", () => {
  it("should have all required model mappings", () => {
    expect(MODEL_NAMES.sonnet).toBeDefined();
    expect(MODEL_NAMES.opus).toBeDefined();
    expect(MODEL_NAMES.haiku).toBeDefined();
  });

  it("should have valid model name format", () => {
    expect(MODEL_NAMES.sonnet).toMatch(/^claude-/);
    expect(MODEL_NAMES.opus).toMatch(/^claude-/);
    expect(MODEL_NAMES.haiku).toMatch(/^claude-/);
  });
});

describe("subAgents", () => {
  const requiredAgents = [
    "security-reviewer",
    "performance-reviewer",
    "quality-reviewer",
    "bug-detector",
    "issue-validator",
  ];

  it("should have all required agents defined", () => {
    for (const agent of requiredAgents) {
      expect(subAgents[agent]).toBeDefined();
    }
  });

  describe.each(requiredAgents)("%s", (agentName) => {
    it("should have required fields", () => {
      const agent: AgentDefinition = subAgents[agentName];
      expect(agent.description).toBeDefined();
      expect(agent.description.length).toBeGreaterThan(0);
      expect(agent.prompt).toBeDefined();
      expect(agent.prompt.length).toBeGreaterThan(0);
      expect(agent.tools).toBeDefined();
      expect(Array.isArray(agent.tools)).toBe(true);
    });

    it("should have valid model if specified", () => {
      const agent: AgentDefinition = subAgents[agentName];
      if (agent.model) {
        expect(["sonnet", "opus", "haiku"]).toContain(agent.model);
      }
    });

    it("should have non-empty tools array", () => {
      const agent: AgentDefinition = subAgents[agentName];
      expect(agent.tools.length).toBeGreaterThan(0);
    });
  });

  describe("agent prompts", () => {
    it("security-reviewer should mention security concerns", () => {
      expect(subAgents["security-reviewer"].prompt).toMatch(/security|vulnerabilit/i);
    });

    it("performance-reviewer should mention performance concerns", () => {
      expect(subAgents["performance-reviewer"].prompt).toMatch(/performance|bottleneck/i);
    });

    it("quality-reviewer should mention code quality", () => {
      expect(subAgents["quality-reviewer"].prompt).toMatch(/quality|bug/i);
    });

    it("bug-detector should mention bug detection", () => {
      expect(subAgents["bug-detector"].prompt).toMatch(/bug|error|logic/i);
    });

    it("issue-validator should mention validation", () => {
      expect(subAgents["issue-validator"].prompt).toMatch(/valid|false positive/i);
    });
  });

  describe("model assignments", () => {
    it("bug-detector should use opus for better reasoning", () => {
      expect(subAgents["bug-detector"].model).toBe("opus");
    });

    it("issue-validator should use opus for validation", () => {
      expect(subAgents["issue-validator"].model).toBe("opus");
    });
  });
});
