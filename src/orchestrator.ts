/**
 * Main orchestrator that coordinates sub-agents for code review.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { subAgents, MODEL_NAMES } from "./agents.js";

export interface ReviewRequest {
  type: "pr" | "files" | "directory";
  target: string;
  baseBranch?: string;
  aspects?: ("security" | "performance" | "quality" | "bugs")[];
}

export interface ReviewResult {
  summary: string;
  issues: Issue[];
  score: number;
  byAgent: Record<string, AgentResult>;
  duration?: number; // execution time in ms
}

export interface Issue {
  severity?: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  category: string;
  file?: string;
  line?: number;
  description: string;
  suggestion?: string;
  agent?: string; // which agent detected this issue
  confidence?: number;
}

export interface AgentResult {
  agent: string;
  issues: Issue[];
  raw: string;
}

// Constants
const MAX_REVIEW_TURNS = 30;
const FALLBACK_SUMMARY_LENGTH = 500;
const FALLBACK_SCORE = 0;

// Two-phase orchestrator prompt inspired by official Claude Code code-review plugin
const ORCHESTRATOR_PROMPT = `You are a code review orchestrator implementing a TWO-PHASE review process.

PHASE 1: DETECTION
- Launch ALL review sub-agents in PARALLEL (multiple Task tool calls in ONE response)
- Collect all potential issues from each agent

PHASE 2: VALIDATION (CRITICAL)
- For each issue found, launch the issue-validator agent to verify it's a TRUE POSITIVE
- Filter out any issues marked as FALSE_POSITIVE
- Only include validated issues in the final result

This two-phase approach ensures HIGH SIGNAL reviews with minimal false positives.

IMPORTANT RULES:
1. Launch ALL detection agents in PARALLEL (not sequentially)
2. After detection, launch validation agents for each issue
3. Only include issues that pass validation
4. If no issues pass validation, that's a GOOD result - return empty issues array

Output format:
{
  "summary": "Brief summary of validated findings",
  "issues": [...], // Only validated TRUE_POSITIVE issues
  "score": 85,
  "byAgent": {...}
}`;

export interface ReviewOptions {
  cwd?: string;
  lang?: "zh" | "en";
  verbose?: boolean;
}

export async function runReview(
  request: ReviewRequest,
  options: ReviewOptions = {}
): Promise<ReviewResult> {
  const { cwd, lang = "zh", verbose = false } = options;
  const startTime = Date.now();
  const aspects = request.aspects ?? ["security", "performance", "quality", "bugs"];
  const workingDir = cwd ?? process.cwd();

  const langPrompt = lang === "zh"
    ? "请使用中文回复所有内容，包括问题描述和建议。"
    : "Please respond in English for all content.";

  const agentMap: Record<string, string> = {
    security: "security-reviewer",
    performance: "performance-reviewer",
    quality: "quality-reviewer",
    bugs: "bug-detector",
  };

  // Filter agents based on requested aspects
  const activeAgents: Record<string, typeof subAgents[string]> = {};
  for (const aspect of aspects) {
    const agentName = agentMap[aspect];
    if (agentName && subAgents[agentName]) {
      activeAgents[agentName] = subAgents[agentName];
    }
  }

  // Build the review prompt
  let reviewTarget: string;
  switch (request.type) {
    case "pr":
      reviewTarget = `Review the PR diff. Base branch: ${request.baseBranch ?? "main"}`;
      break;
    case "files": {
      // Parse JSON array if present, otherwise treat as space-separated (backward compatible)
      let files: string[];
      try {
        files = JSON.parse(request.target);
      } catch {
        files = request.target.split(" ").filter(Boolean);
      }
      reviewTarget = `Review these files: ${files.map(f => `"${f}"`).join(", ")}`;
      break;
    }
    case "directory":
      reviewTarget = `Review all code files in directory: ${request.target}`;
      break;
  }

  const prompt = `${reviewTarget}

${langPrompt}

Launch ALL of the following sub-agents IN PARALLEL (multiple Task tool calls in one response):
${aspects.map(a => `- ${agentMap[a]}`).join("\n")}

After all agents complete, aggregate results into JSON format.`;

  let resultText = "";

  const response = query({
    prompt,
    options: {
      model: MODEL_NAMES.sonnet,
      systemPrompt: ORCHESTRATOR_PROMPT,
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      cwd: workingDir,
      agents: activeAgents,
      maxTurns: MAX_REVIEW_TURNS,
      stderr: (data: string) => process.stderr.write(data),
    },
  });

  const activeAgentNames = Object.keys(activeAgents);
  const agentStatus: Record<string, string> = {};
  activeAgentNames.forEach(name => agentStatus[name] = "pending");

  for await (const message of response) {
    // Track subagent progress - use type guard for safety
    if (message.type === "system" && "subtype" in message) {
      const msg = message as Record<string, unknown>;
      const subtype = typeof msg.subtype === "string" ? msg.subtype : undefined;
      const agentName = typeof msg.agent_name === "string" ? msg.agent_name : undefined;
      if (subtype === "agent_start" && agentName) {
        agentStatus[agentName] = "running";
        console.error(`  ▶ [${agentName}] Started`);
      } else if (subtype === "agent_stop" && agentName) {
        agentStatus[agentName] = "done";
        console.error(`  ✓ [${agentName}] Completed`);
      }
    }

    // Check for tool_use to detect Task tool calls (subagent launches)
    if (message.type === "assistant") {
      const content = message.message.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === "tool_use" && block.name === "Task") {
            const input = block.input as { subagent_type?: string; description?: string };
            if (input.subagent_type) {
              console.error(`  → Launching: ${input.subagent_type} - ${input.description || ""}`);
            }
          }
          if (block.type === "text" && "text" in block) {
            resultText += block.text;
            if (verbose) {
              console.error(`  [verbose] Text: ${block.text.slice(0, 100)}...`);
            }
          }
        }
      } else if (typeof content === "string") {
        resultText += content;
      }
    }

    if (message.type === "result") {
      const duration = Date.now() - startTime;
      console.error(`  ✓ Review completed in ${(duration / 1000).toFixed(1)}s`);
    }
  }

  const result = parseResult(resultText);
  result.duration = Date.now() - startTime;
  return result;
}

// Exported for testing
export function parseResult(text: string): ReviewResult {
  // Try to extract JSON from the response
  const jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    try {
      return JSON.parse(jsonMatch[1]);
    } catch (e) {
      console.error("Warning: Failed to parse JSON from code block:", (e as Error).message);
    }
  }

  // Try direct JSON parse
  try {
    const jsonStart = text.indexOf("{");
    const jsonEnd = text.lastIndexOf("}");
    if (jsonStart !== -1 && jsonEnd !== -1) {
      return JSON.parse(text.slice(jsonStart, jsonEnd + 1));
    }
  } catch (e) {
    console.error("Warning: Failed to parse JSON directly:", (e as Error).message);
  }

  // Default result with warning
  console.error("Warning: Could not parse review result as JSON. Using fallback.");
  return {
    summary: `解析失败。原始响应: ${text.slice(0, FALLBACK_SUMMARY_LENGTH)}`,
    issues: [],
    score: FALLBACK_SCORE,
    byAgent: {},
  };
}
