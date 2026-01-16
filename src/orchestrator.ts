/**
 * Main orchestrator that coordinates sub-agents for code review.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { subAgents } from "./agents.js";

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
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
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

const ORCHESTRATOR_PROMPT = `You are a code review orchestrator. Your job is to:

1. Analyze the review request
2. Delegate to specialized sub-agents based on the requested aspects
3. Aggregate and deduplicate results
4. Provide a final summary with overall score (0-100)

IMPORTANT: Launch ALL sub-agents in PARALLEL by making multiple Task tool calls in a SINGLE response.
Do NOT wait for one agent to complete before launching the next.

For each review:
1. First understand what needs to be reviewed (PR diff, files, or directory)
2. Launch ALL appropriate sub-agents simultaneously using multiple Task tool calls in ONE message
3. Wait for all agents to complete and collect their findings
4. Deduplicate similar issues
5. Calculate overall score based on issue severity
6. Return structured JSON result

Output format:
{
  "summary": "Brief summary of findings",
  "issues": [...],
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
    case "files":
      reviewTarget = `Review these files: ${request.target}`;
      break;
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
      model: "claude-sonnet-4-5-20250929",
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
    // Track subagent progress
    if (message.type === "system" && "subtype" in message) {
      const subtype = (message as { subtype?: string }).subtype;
      const agentName = (message as { agent_name?: string }).agent_name;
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

function parseResult(text: string): ReviewResult {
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
