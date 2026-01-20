/**
 * Sub-agent definitions for specialized code review tasks.
 * Inspired by Claude Code official code-review plugin.
 * Focus on HIGH SIGNAL issues only, with validation step.
 */
import { loadPrompt, type PromptLang } from "./prompts.js";

// Model name mapping (SDK uses short names, gateway needs full names)
export const MODEL_NAMES = {
  sonnet: "claude-sonnet-4-5-20250929",
  opus: "claude-opus-4-5-20251101",
  haiku: "claude-haiku-4-5-20251001",
} as const;

export type ModelShortName = keyof typeof MODEL_NAMES;

export interface AgentDefinition {
  description: string;
  prompt: string;
  tools: string[];
  model?: ModelShortName;
}

// Agent metadata (without prompts, which are loaded dynamically)
interface AgentMeta {
  description: string;
  tools: string[];
  model?: ModelShortName;
}

const agentMeta: Record<string, AgentMeta> = {
  "security-reviewer": {
    description: "Security vulnerability detection specialist.",
    tools: ["Read", "Glob", "Grep", "Bash"],
    model: "sonnet",
  },
  "performance-reviewer": {
    description: "Performance bottleneck detection specialist.",
    tools: ["Read", "Glob", "Grep", "Bash"],
    model: "sonnet",
  },
  "quality-reviewer": {
    description: "Code quality specialist focusing on bugs from poor practices.",
    tools: ["Read", "Glob", "Grep", "Bash"],
    model: "sonnet",
  },
  "bug-detector": {
    description: "Bug and logic error detection specialist. Uses stronger model for reasoning.",
    tools: ["Read", "Glob", "Grep", "Bash"],
    model: "opus",
  },
  "claudemd-reviewer": {
    description: "CLAUDE.md compliance checker. Verifies code follows project guidelines.",
    tools: ["Read", "Glob", "Grep"],
    model: "sonnet",
  },
  "issue-validator": {
    description: "Validates issues found by other agents to filter false positives.",
    tools: ["Read", "Glob", "Grep"],
    model: "opus",
  },
  "unified-reviewer": {
    description: "Comprehensive code reviewer covering security, performance, quality, and bugs in a single pass.",
    tools: ["Read", "Glob", "Grep", "Bash"],
    model: "opus",
  },
};

/**
 * Get sub-agents with prompts loaded for the specified language.
 * @param lang - Language code for prompts (default: "en")
 * @returns Record of agent definitions with localized prompts
 */
export function getSubAgents(lang: PromptLang = "en"): Record<string, AgentDefinition> {
  const agents: Record<string, AgentDefinition> = {};

  for (const [name, meta] of Object.entries(agentMeta)) {
    agents[name] = {
      ...meta,
      prompt: loadPrompt(name, lang),
    };
  }

  return agents;
}

// Default export for backward compatibility (English)
export const subAgents = getSubAgents("en");
