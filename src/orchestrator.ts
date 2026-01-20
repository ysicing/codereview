/**
 * Main orchestrator that coordinates sub-agents for code review.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { getSubAgents, MODEL_NAMES, type AgentDefinition } from "./agents.js";
import { loadPrompt, type PromptLang } from "./prompts.js";
import { buildFilterInstructions, type FileFilter } from "./filters.js";

export interface ReviewRequest {
  type: "pr" | "files" | "directory";
  target: string;
  baseBranch?: string;
  aspects?: ("security" | "performance" | "quality" | "bugs")[];
  // PR context for better review
  prTitle?: string;
  prBody?: string;
  claudeMdFiles?: string[];
  // File filtering
  include?: string[];
  exclude?: string[];
}

export interface ReviewResult {
  summary: string;
  issues: Issue[];
  score: number;
  statistics: ReviewStatistics;
  duration?: number; // execution time in ms
  usage?: TokenUsage; // token consumption
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd?: number;
}

export interface ReviewStatistics {
  total: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  byAgent: Record<string, number>;
}

export interface Issue {
  severity?: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  category: string;
  file?: string;
  line?: number;
  endLine?: number; // for line ranges
  description: string;
  suggestion?: string;
  agent?: string; // which agent detected this issue
  confidence?: number;
  validated?: boolean; // whether issue passed validation
}

// Constants
const MAX_REVIEW_TURNS = 30;
const FALLBACK_SUMMARY_LENGTH = 500;
const FALLBACK_SCORE = 0;

export interface ReviewOptions {
  cwd?: string;
  lang?: "zh" | "en";
  verbose?: boolean;
  repoInfo?: { owner: string; repo: string };
  fullSha?: string;
  defaultSonnetModel?: boolean;
  unified?: boolean;
}

export async function runReview(
  request: ReviewRequest,
  options: ReviewOptions = {}
): Promise<ReviewResult> {
  const { cwd, lang = "zh", verbose = false, defaultSonnetModel = false, unified = false } = options;
  const startTime = Date.now();
  const aspects = request.aspects ?? ["security", "performance", "quality", "bugs"];
  const workingDir = cwd ?? process.cwd();

  // Load prompts and agents for the specified language
  const promptLang: PromptLang = lang;
  const ORCHESTRATOR_PROMPT = loadPrompt("orchestrator", promptLang);
  const subAgents = getSubAgents(promptLang);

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
  const activeAgents: Record<string, AgentDefinition> = {};

  if (unified) {
    // Unified mode: single agent covers all aspects
    activeAgents["unified-reviewer"] = subAgents["unified-reviewer"];
    // Add CLAUDE.md reviewer if needed (still separate for compliance checking)
    if (request.claudeMdFiles && request.claudeMdFiles.length > 0) {
      activeAgents["claudemd-reviewer"] = subAgents["claudemd-reviewer"];
    }
  } else {
    // Multi-agent mode: separate agents for each aspect
    for (const aspect of aspects) {
      const agentName = agentMap[aspect];
      if (agentName && subAgents[agentName]) {
        activeAgents[agentName] = subAgents[agentName];
      }
    }

    // Add CLAUDE.md reviewer if CLAUDE.md files are present
    if (request.claudeMdFiles && request.claudeMdFiles.length > 0) {
      activeAgents["claudemd-reviewer"] = subAgents["claudemd-reviewer"];
    }

    // Always include validator in multi-agent mode
    activeAgents["issue-validator"] = subAgents["issue-validator"];
  }

  // Override models to sonnet if defaultSonnetModel is enabled
  if (defaultSonnetModel) {
    for (const name of Object.keys(activeAgents)) {
      activeAgents[name] = { ...activeAgents[name], model: "sonnet" };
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

  // Build PR context section
  let prContext = "";
  if (request.prTitle) {
    prContext += `\nPR Title: ${request.prTitle}`;
  }
  if (request.prBody) {
    prContext += `\nPR Description: ${request.prBody.slice(0, 500)}${request.prBody.length > 500 ? "..." : ""}`;
  }
  if (request.claudeMdFiles && request.claudeMdFiles.length > 0) {
    prContext += `\n\nRelevant CLAUDE.md files to check for compliance:`;
    for (const file of request.claudeMdFiles) {
      prContext += `\n- ${file}`;
    }
    prContext += `\n\nWhen checking CLAUDE.md compliance, read these files and verify violations against specific rules.`;
  }

  // Build file filter instructions
  const fileFilter: FileFilter = {
    include: request.include,
    exclude: request.exclude,
  };
  const filterInstructions = buildFilterInstructions(fileFilter);

  // Build prompt based on mode
  let prompt: string;

  if (unified) {
    // Unified mode: single comprehensive reviewer
    const agentsToLaunch = ["- unified-reviewer (comprehensive code review)"];
    if (request.claudeMdFiles && request.claudeMdFiles.length > 0) {
      agentsToLaunch.push("- claudemd-reviewer (CLAUDE.md compliance)");
    }

    prompt = `${reviewTarget}
${prContext}

${filterInstructions}

${langPrompt}

Launch the following sub-agent(s):
${agentsToLaunch.join("\n")}

The unified-reviewer will check for security vulnerabilities, performance issues, code quality problems, and logic bugs in a single pass.
Only include HIGH SIGNAL issues with confidence >= 80. Return results in JSON format.`;
  } else {
    // Multi-agent mode: separate agents for each aspect
    const agentsToLaunch = aspects.map(a => `- ${agentMap[a]}`);
    if (request.claudeMdFiles && request.claudeMdFiles.length > 0) {
      agentsToLaunch.push("- claudemd-reviewer (CLAUDE.md compliance)");
    }

    const validationInstructions = `After all agents complete:
1. For each issue found, validate it using the issue-validator agent
2. Filter out any issues that fail validation
3. Aggregate validated results into JSON format`;

    prompt = `${reviewTarget}
${prContext}

${filterInstructions}

${langPrompt}

Launch ALL of the following sub-agents IN PARALLEL (multiple Task tool calls in one response):
${agentsToLaunch.join("\n")}

${validationInstructions}

Remember: Only include HIGH SIGNAL issues that are definitely real problems.`;
  }

  let resultText = "";
  let tokenUsage: TokenUsage | undefined;

  const response = query({
    prompt,
    options: {
      model: MODEL_NAMES.sonnet,
      settingSources: ["user", "project", "local"],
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

  try {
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
              console.error(`  [verbose] Text chunk (${block.text.length} chars): ${block.text.slice(0, 200)}${block.text.length > 200 ? "..." : ""}`);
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
      // Extract final result content - this is the authoritative response
      const resultMsg = message as Record<string, unknown>;
      if (verbose) {
        console.error(`  [verbose] Result message keys: ${Object.keys(resultMsg).join(", ")}`);
        console.error(`  [verbose] Accumulated text length: ${resultText.length}`);
      }
      // Try multiple possible field names for the result
      let finalText: string | undefined;
      if (typeof resultMsg.text === "string") {
        finalText = resultMsg.text;
      } else if (typeof resultMsg.result === "string") {
        finalText = resultMsg.result;
      } else if (typeof resultMsg.result === "object" && resultMsg.result !== null) {
        // result might be an object, try to extract text from it
        const resultObj = resultMsg.result as Record<string, unknown>;
        if (typeof resultObj.text === "string") {
          finalText = resultObj.text;
        } else if (typeof resultObj.content === "string") {
          finalText = resultObj.content;
        }
      } else if (typeof resultMsg.content === "string") {
        finalText = resultMsg.content;
      } else if (typeof resultMsg.output === "string") {
        finalText = resultMsg.output;
      } else if (Array.isArray(resultMsg.content)) {
        // Handle content blocks array
        const texts: string[] = [];
        for (const block of resultMsg.content) {
          if (typeof block === "object" && block !== null && "text" in block) {
            texts.push((block as { text: string }).text);
          }
        }
        if (texts.length > 0) {
          finalText = texts.join("");
        }
      }
      if (finalText && finalText.length > resultText.length) {
        if (verbose) {
          console.error(`  [verbose] Using result text (${finalText.length} chars) instead of accumulated (${resultText.length} chars)`);
        }
        resultText = finalText;
      }

      // Extract token usage from result message
      // Try modelUsage first (contains per-model breakdown with full totals)
      let totalInput = 0, totalOutput = 0;
      if (resultMsg.modelUsage && typeof resultMsg.modelUsage === "object") {
        const modelUsage = resultMsg.modelUsage as Record<string, { input_tokens?: number; output_tokens?: number }>;
        for (const usage of Object.values(modelUsage)) {
          totalInput += usage.input_tokens ?? 0;
          totalOutput += usage.output_tokens ?? 0;
        }
      }

      if (totalInput > 0 || totalOutput > 0) {
        tokenUsage = {
          inputTokens: totalInput,
          outputTokens: totalOutput,
          totalTokens: totalInput + totalOutput,
          costUsd: typeof resultMsg.total_cost_usd === "number" ? resultMsg.total_cost_usd : undefined,
        };
      } else if (resultMsg.usage && typeof resultMsg.usage === "object") {
        const usage = resultMsg.usage as Record<string, unknown>;
        tokenUsage = {
          inputTokens: (usage.input_tokens as number) ?? 0,
          outputTokens: (usage.output_tokens as number) ?? 0,
          totalTokens: ((usage.input_tokens as number) ?? 0) + ((usage.output_tokens as number) ?? 0),
          costUsd: typeof resultMsg.total_cost_usd === "number" ? resultMsg.total_cost_usd : undefined,
        };
      }
    }
  }
  } catch (err) {
    // Handle process exit errors gracefully - the review may have completed
    if (verbose) {
      console.error(`  [verbose] Caught error during review: ${(err as Error).message}`);
    }
    // If we have accumulated text, try to parse it anyway
    if (resultText.length > 0) {
      console.error(`  ⚠ Process error occurred but attempting to parse ${resultText.length} chars of accumulated results`);
    } else {
      // No results to parse, rethrow the error
      throw err;
    }
  }

  const result = parseResult(resultText);
  result.duration = Date.now() - startTime;
  result.usage = tokenUsage;
  return result;
}

// Exported for testing
export function parseResult(text: string): ReviewResult {
  // Strategy 1: Try to extract JSON from code block (most reliable)
  const jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      if (isValidReviewResult(parsed)) {
        return normalizeResult(parsed);
      }
    } catch (e) {
      console.error("Warning: Failed to parse JSON from code block:", (e as Error).message);
      // Try to repair truncated JSON from code block
      const repaired = repairTruncatedJson(jsonMatch[1]);
      if (repaired) {
        try {
          const parsed = JSON.parse(repaired);
          if (isValidReviewResult(parsed)) {
            console.error("Info: Successfully repaired truncated JSON from code block");
            return normalizeResult(parsed);
          }
        } catch {
          // Repair didn't help
        }
      }
    }
  }

  // Strategy 2: Find balanced JSON object
  try {
    const jsonStr = extractBalancedJson(text);
    if (jsonStr) {
      const parsed = JSON.parse(jsonStr);
      if (isValidReviewResult(parsed)) {
        return normalizeResult(parsed);
      }
    }
  } catch (e) {
    console.error("Warning: Failed to parse balanced JSON:", (e as Error).message);
  }

  // Strategy 3: Direct JSON parse from first { to last }
  const jsonStart = text.indexOf("{");
  const jsonEnd = text.lastIndexOf("}");

  if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1));
      if (isValidReviewResult(parsed)) {
        return normalizeResult(parsed);
      }
    } catch (e) {
      console.error("Warning: Failed to parse JSON directly:", (e as Error).message);
    }
  }

  // Strategy 4: Try to repair truncated JSON
  if (jsonStart !== -1) {
    const repaired = repairTruncatedJson(text.slice(jsonStart));
    if (repaired) {
      try {
        const parsed = JSON.parse(repaired);
        if (isValidReviewResult(parsed)) {
          console.error("Info: Successfully repaired truncated JSON");
          return normalizeResult(parsed);
        }
      } catch {
        // Repair didn't help
      }
    }
  }

  // Default result with warning
  console.error("Warning: Could not parse review result as JSON. Using fallback.");
  return {
    summary: `解析失败。原始响应: ${text.slice(0, FALLBACK_SUMMARY_LENGTH)}`,
    issues: [],
    score: FALLBACK_SCORE,
    statistics: {
      total: 0,
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      byAgent: {},
    },
  };
}

// Normalize result to ensure statistics is properly computed from issues
function normalizeResult(parsed: Record<string, unknown>): ReviewResult {
  const issues = parsed.issues as Issue[];

  // Compute statistics from issues
  const statistics: ReviewStatistics = {
    total: issues.length,
    critical: issues.filter(i => i.severity?.toUpperCase() === "CRITICAL").length,
    high: issues.filter(i => i.severity?.toUpperCase() === "HIGH").length,
    medium: issues.filter(i => i.severity?.toUpperCase() === "MEDIUM").length,
    low: issues.filter(i => i.severity?.toUpperCase() === "LOW").length,
    byAgent: {},
  };

  // Count issues by agent
  for (const issue of issues) {
    const agent = issue.agent ?? "unknown";
    statistics.byAgent[agent] = (statistics.byAgent[agent] ?? 0) + 1;
  }

  // Merge with any provided statistics (prefer computed values)
  const providedStats = parsed.statistics as Partial<ReviewStatistics> | undefined;
  if (providedStats?.byAgent) {
    // Keep agents with 0 issues from the model's output
    for (const [agent, count] of Object.entries(providedStats.byAgent)) {
      if (!(agent in statistics.byAgent)) {
        statistics.byAgent[agent] = count as number;
      }
    }
  }

  return {
    summary: parsed.summary as string,
    issues,
    score: parsed.score as number,
    statistics,
  };
}

// Try to repair truncated JSON by closing open structures
function repairTruncatedJson(text: string): string | null {
  // Find what's open and needs closing
  let inString = false;
  let escape = false;
  const stack: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (escape) {
      escape = false;
      continue;
    }

    if (char === "\\") {
      escape = true;
      continue;
    }

    if (char === '"' && !escape) {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === "{") stack.push("}");
    else if (char === "[") stack.push("]");
    else if (char === "}" || char === "]") {
      if (stack.length > 0 && stack[stack.length - 1] === char) {
        stack.pop();
      }
    }
  }

  if (stack.length === 0) return null; // Already balanced

  // Try to close the JSON
  let repaired = text;

  // If we're in a string, close it first
  if (inString) {
    // Truncate to last complete property
    const lastQuote = repaired.lastIndexOf('"');
    const lastColon = repaired.lastIndexOf(":");
    if (lastColon > lastQuote) {
      // We're in a value string, try to close it
      repaired += '"';
    } else {
      // Malformed, can't repair easily
      return null;
    }
  }

  // Close all open brackets
  repaired += stack.reverse().join("");

  return repaired;
}

// Validate that parsed object has required ReviewResult fields
function isValidReviewResult(obj: unknown): obj is Record<string, unknown> & { summary: string; issues: Issue[]; score: number } {
  if (typeof obj !== "object" || obj === null) return false;
  const r = obj as Record<string, unknown>;
  return (
    typeof r.summary === "string" &&
    Array.isArray(r.issues) &&
    typeof r.score === "number"
  );
}

// Extract first balanced JSON object from text
function extractBalancedJson(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i];

    if (escape) {
      escape = false;
      continue;
    }

    if (char === "\\") {
      escape = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null; // Unbalanced
}
