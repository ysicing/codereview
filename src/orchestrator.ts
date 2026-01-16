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
}

export interface Issue {
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  category: string;
  file?: string;
  line?: number;
  description: string;
  suggestion?: string;
}

export interface AgentResult {
  agent: string;
  issues: Issue[];
  raw: string;
}

const ORCHESTRATOR_PROMPT = `You are a code review orchestrator. Your job is to:

1. Analyze the review request
2. Delegate to specialized sub-agents based on the requested aspects
3. Aggregate and deduplicate results
4. Provide a final summary with overall score (0-100)

For each review:
1. First understand what needs to be reviewed (PR diff, files, or directory)
2. Launch appropriate sub-agents using the Task tool
3. Collect their findings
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

export async function runReview(
  request: ReviewRequest,
  cwd?: string,
  lang: "zh" | "en" = "zh"
): Promise<ReviewResult> {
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

Use the following sub-agents to perform the review:
${aspects.map(a => `- ${agentMap[a]}`).join("\n")}

Launch all agents, then aggregate results into JSON format.`;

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
      maxTurns: 30,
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
          }
        }
      } else if (typeof content === "string") {
        resultText += content;
      }
    }

    if (message.type === "result") {
      console.error("  ✓ Review completed");
    }
  }

  return parseResult(resultText);
}

function parseResult(text: string): ReviewResult {
  // Try to extract JSON from the response
  const jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    try {
      return JSON.parse(jsonMatch[1]);
    } catch {
      // Fall through
    }
  }

  // Try direct JSON parse
  try {
    const jsonStart = text.indexOf("{");
    const jsonEnd = text.lastIndexOf("}");
    if (jsonStart !== -1 && jsonEnd !== -1) {
      return JSON.parse(text.slice(jsonStart, jsonEnd + 1));
    }
  } catch {
    // Fall through
  }

  // Default result
  return {
    summary: text.slice(0, 500),
    issues: [],
    score: 70,
    byAgent: {},
  };
}
