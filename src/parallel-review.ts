/**
 * Parallel review execution - bypasses orchestrator for true parallelism.
 * Each reviewer agent runs in its own query() call via Promise.all.
 * Includes batch validation step to filter false positives.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { getSubAgents, MODEL_NAMES, type ModelShortName } from "./agents.js";
import { loadPrompt, type PromptLang } from "./prompts.js";
import { buildFilterInstructions, type FileFilter } from "./filters.js";
import type { ReviewRequest, ReviewResult, ReviewOptions, Issue, TokenUsage } from "./orchestrator.js";

const MAX_AGENT_TURNS = 15;
const VALIDATION_BATCH_SIZE = 5;

interface AgentResult {
  agent: string;
  issues: Issue[];
  usage?: { inputTokens: number; outputTokens: number; costUsd?: number };
}

interface ValidationResult {
  validated: Array<{
    original_issue: Issue;
    verdict: "TRUE_POSITIVE" | "FALSE_POSITIVE";
    reason: string;
    confidence: number;
  }>;
}

/**
 * Run a single reviewer agent and extract issues from its output.
 */
async function runAgent(
  agentName: string,
  prompt: string,
  systemPrompt: string,
  model: string,
  cwd: string,
  verbose: boolean
): Promise<AgentResult> {
  const startTime = Date.now();
  if (verbose) {
    console.error(`  ▶ [${agentName}] Starting...`);
  }

  let resultText = "";
  let usage: AgentResult["usage"];

  try {
    const response = query({
      prompt,
      options: {
        model,
        settingSources: ["user", "project", "local"],
        systemPrompt,
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        cwd,
        maxTurns: MAX_AGENT_TURNS,
        stderr: verbose ? (data: string) => process.stderr.write(`    [${agentName}] ${data}`) : undefined,
      },
    });

    for await (const message of response) {
      if (message.type === "assistant") {
        const content = message.message.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === "text" && "text" in block) {
              resultText += block.text;
            }
          }
        } else if (typeof content === "string") {
          resultText += content;
        }
      }

      if (message.type === "result") {
        const resultMsg = message as Record<string, unknown>;
        // Extract usage
        let totalInput = 0, totalOutput = 0;
        if (resultMsg.modelUsage && typeof resultMsg.modelUsage === "object") {
          const modelUsage = resultMsg.modelUsage as Record<string, { input_tokens?: number; output_tokens?: number }>;
          for (const u of Object.values(modelUsage)) {
            totalInput += u.input_tokens ?? 0;
            totalOutput += u.output_tokens ?? 0;
          }
        }
        if (totalInput > 0 || totalOutput > 0) {
          usage = {
            inputTokens: totalInput,
            outputTokens: totalOutput,
            costUsd: typeof resultMsg.total_cost_usd === "number" ? resultMsg.total_cost_usd : undefined,
          };
        }

        // Try to get final text from result
        let finalText: string | undefined;
        if (typeof resultMsg.text === "string") finalText = resultMsg.text;
        else if (typeof resultMsg.result === "string") finalText = resultMsg.result;
        if (finalText && finalText.length > resultText.length) {
          resultText = finalText;
        }
      }
    }
  } catch (err) {
    if (verbose) {
      console.error(`  ✗ [${agentName}] Error: ${(err as Error).message}`);
    }
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.error(`  ✓ [${agentName}] Completed in ${duration}s`);

  // Parse issues from result
  const issues = parseAgentIssues(resultText, agentName);
  return { agent: agentName, issues, usage };
}

/**
 * Parse issues from agent output text.
 */
function parseAgentIssues(text: string, agentName: string): Issue[] {
  // Try to extract JSON from code block
  const jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      if (Array.isArray(parsed.issues)) {
        return parsed.issues.map((i: Issue) => ({ ...i, agent: agentName }));
      }
      if (Array.isArray(parsed)) {
        return parsed.map((i: Issue) => ({ ...i, agent: agentName }));
      }
    } catch {
      // Fall through
    }
  }

  // Try direct JSON parse
  const jsonStart = text.indexOf("{");
  const jsonEnd = text.lastIndexOf("}");
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1));
      if (Array.isArray(parsed.issues)) {
        return parsed.issues.map((i: Issue) => ({ ...i, agent: agentName }));
      }
    } catch {
      // Fall through
    }
  }

  return [];
}

/**
 * Validate a batch of issues using issue-validator agent.
 */
async function validateIssues(
  issues: Issue[],
  validatorPrompt: string,
  model: string,
  cwd: string,
  lang: string,
  verbose: boolean
): Promise<{ validatedIssues: Issue[]; usage?: AgentResult["usage"] }> {
  if (issues.length === 0) {
    return { validatedIssues: [] };
  }

  const langPrompt = lang === "zh"
    ? "请使用中文回复。"
    : "Please respond in English.";

  const issuesJson = JSON.stringify(issues, null, 2);
  const prompt = `Validate the following issues and determine if they are TRUE_POSITIVE or FALSE_POSITIVE.

${langPrompt}

Issues to validate:
\`\`\`json
${issuesJson}
\`\`\`

Read the relevant code files and verify each issue. Output your validation results as JSON.`;

  const startTime = Date.now();
  if (verbose) {
    console.error(`  ▶ [issue-validator] Validating ${issues.length} issues...`);
  }

  let resultText = "";
  let usage: AgentResult["usage"];

  try {
    const response = query({
      prompt,
      options: {
        model,
        settingSources: ["user", "project", "local"],
        systemPrompt: validatorPrompt,
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        cwd,
        maxTurns: MAX_AGENT_TURNS,
        stderr: verbose ? (data: string) => process.stderr.write(`    [validator] ${data}`) : undefined,
      },
    });

    for await (const message of response) {
      if (message.type === "assistant") {
        const content = message.message.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === "text" && "text" in block) {
              resultText += block.text;
            }
          }
        } else if (typeof content === "string") {
          resultText += content;
        }
      }

      if (message.type === "result") {
        const resultMsg = message as Record<string, unknown>;
        let totalInput = 0, totalOutput = 0;
        if (resultMsg.modelUsage && typeof resultMsg.modelUsage === "object") {
          const modelUsage = resultMsg.modelUsage as Record<string, { input_tokens?: number; output_tokens?: number }>;
          for (const u of Object.values(modelUsage)) {
            totalInput += u.input_tokens ?? 0;
            totalOutput += u.output_tokens ?? 0;
          }
        }
        if (totalInput > 0 || totalOutput > 0) {
          usage = {
            inputTokens: totalInput,
            outputTokens: totalOutput,
            costUsd: typeof resultMsg.total_cost_usd === "number" ? resultMsg.total_cost_usd : undefined,
          };
        }

        let finalText: string | undefined;
        if (typeof resultMsg.text === "string") finalText = resultMsg.text;
        else if (typeof resultMsg.result === "string") finalText = resultMsg.result;
        if (finalText && finalText.length > resultText.length) {
          resultText = finalText;
        }
      }
    }
  } catch (err) {
    if (verbose) {
      console.error(`  ✗ [issue-validator] Error: ${(err as Error).message}`);
    }
    // On error, return all issues as validated (fail-open)
    return { validatedIssues: issues.map(i => ({ ...i, validated: true })), usage };
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.error(`  ✓ [issue-validator] Completed in ${duration}s`);

  // Parse validation results
  const validatedIssues: Issue[] = [];
  const validationResult = parseValidationResult(resultText);

  if (validationResult) {
    for (const v of validationResult.validated) {
      if (v.verdict === "TRUE_POSITIVE") {
        validatedIssues.push({
          ...v.original_issue,
          validated: true,
          confidence: v.confidence,
        });
      }
    }
  } else {
    // If parsing fails, return all issues (fail-open)
    if (verbose) {
      console.error(`  ⚠ [issue-validator] Failed to parse validation result, keeping all issues`);
    }
    return { validatedIssues: issues.map(i => ({ ...i, validated: true })), usage };
  }

  return { validatedIssues, usage };
}

/**
 * Parse validation result from validator output.
 */
function parseValidationResult(text: string): ValidationResult | null {
  // Try to extract JSON from code block
  const jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      if (Array.isArray(parsed.validated)) {
        return parsed as ValidationResult;
      }
    } catch {
      // Fall through
    }
  }

  // Try direct JSON parse
  const jsonStart = text.indexOf("{");
  const jsonEnd = text.lastIndexOf("}");
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1));
      if (Array.isArray(parsed.validated)) {
        return parsed as ValidationResult;
      }
    } catch {
      // Fall through
    }
  }

  return null;
}

/**
 * Run parallel code review - each agent runs in its own query() call.
 */
export async function runParallelReview(
  request: ReviewRequest,
  options: ReviewOptions = {}
): Promise<ReviewResult> {
  const { cwd = process.cwd(), lang = "zh", verbose = false, defaultSonnetModel = false } = options;
  const startTime = Date.now();
  const aspects = request.aspects ?? ["security", "performance", "quality", "bugs"];

  const subAgents = getSubAgents(lang as PromptLang);

  const agentMap: Record<string, string> = {
    security: "security-reviewer",
    performance: "performance-reviewer",
    quality: "quality-reviewer",
    bugs: "bug-detector",
  };

  // Build review context
  let reviewTarget: string;
  switch (request.type) {
    case "pr":
      reviewTarget = `Review the PR diff. Base branch: ${request.baseBranch ?? "main"}`;
      break;
    case "files": {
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

  let prContext = "";
  if (request.prTitle) prContext += `\nPR Title: ${request.prTitle}`;
  if (request.prBody) prContext += `\nPR Description: ${request.prBody.slice(0, 500)}`;

  const fileFilter: FileFilter = { include: request.include, exclude: request.exclude };
  const filterInstructions = buildFilterInstructions(fileFilter);

  const langPrompt = lang === "zh"
    ? "请使用中文回复所有内容。"
    : "Please respond in English.";

  // Build agent tasks
  const agentTasks: Promise<AgentResult>[] = [];

  for (const aspect of aspects) {
    const agentName = agentMap[aspect];
    if (!agentName || !subAgents[agentName]) continue;

    const agent = subAgents[agentName];
    const model = defaultSonnetModel ? MODEL_NAMES.sonnet : MODEL_NAMES[agent.model as ModelShortName ?? "sonnet"];

    const prompt = `${reviewTarget}
${prContext}

${filterInstructions}

${langPrompt}

Output your findings as JSON with an "issues" array. Each issue should have: severity, category, file, line, description, suggestion.`;

    agentTasks.push(runAgent(agentName, prompt, agent.prompt, model, cwd, verbose));
  }

  // Add CLAUDE.md reviewer if needed
  if (request.claudeMdFiles && request.claudeMdFiles.length > 0) {
    const agent = subAgents["claudemd-reviewer"];
    if (agent) {
      const model = defaultSonnetModel ? MODEL_NAMES.sonnet : MODEL_NAMES[agent.model as ModelShortName ?? "sonnet"];
      const prompt = `${reviewTarget}
${prContext}

CLAUDE.md files to check: ${request.claudeMdFiles.join(", ")}

${langPrompt}

Output your findings as JSON with an "issues" array.`;

      agentTasks.push(runAgent("claudemd-reviewer", prompt, agent.prompt, model, cwd, verbose));
    }
  }

  console.error(`  Starting ${agentTasks.length} review agents in parallel...`);

  // Phase 1: Run all detection agents in parallel
  const results = await Promise.all(agentTasks);

  // Aggregate detection results
  let allIssues: Issue[] = [];
  let totalInput = 0, totalOutput = 0, totalCost = 0;

  for (const result of results) {
    allIssues.push(...result.issues);
    if (result.usage) {
      totalInput += result.usage.inputTokens;
      totalOutput += result.usage.outputTokens;
      totalCost += result.usage.costUsd ?? 0;
    }
  }

  console.error(`  Phase 1 complete: ${allIssues.length} issues detected`);

  // Phase 2: Validate issues in batches (parallel)
  if (allIssues.length > 0) {
    const validator = subAgents["issue-validator"];
    const validatorModel = defaultSonnetModel ? MODEL_NAMES.sonnet : MODEL_NAMES[validator.model as ModelShortName ?? "opus"];

    // Split issues into batches
    const batches: Issue[][] = [];
    for (let i = 0; i < allIssues.length; i += VALIDATION_BATCH_SIZE) {
      batches.push(allIssues.slice(i, i + VALIDATION_BATCH_SIZE));
    }

    console.error(`  Starting ${batches.length} validator(s) in parallel for ${allIssues.length} issues...`);

    // Run validators in parallel
    const validationTasks = batches.map(batch =>
      validateIssues(batch, validator.prompt, validatorModel, cwd, lang, verbose)
    );
    const validationResults = await Promise.all(validationTasks);

    // Aggregate validated issues
    allIssues = [];
    for (const vr of validationResults) {
      allIssues.push(...vr.validatedIssues);
      if (vr.usage) {
        totalInput += vr.usage.inputTokens;
        totalOutput += vr.usage.outputTokens;
        totalCost += vr.usage.costUsd ?? 0;
      }
    }

    console.error(`  Phase 2 complete: ${allIssues.length} issues validated`);
  }

  // Calculate statistics
  const statistics = {
    total: allIssues.length,
    critical: allIssues.filter(i => i.severity === "CRITICAL").length,
    high: allIssues.filter(i => i.severity === "HIGH").length,
    medium: allIssues.filter(i => i.severity === "MEDIUM").length,
    low: allIssues.filter(i => i.severity === "LOW").length,
    byAgent: {} as Record<string, number>,
  };

  for (const issue of allIssues) {
    const agent = issue.agent ?? "unknown";
    statistics.byAgent[agent] = (statistics.byAgent[agent] ?? 0) + 1;
  }

  // Calculate score
  let score = 100;
  if (statistics.critical > 0) score = Math.max(0, 49 - statistics.critical * 10);
  else if (statistics.high > 0) score = Math.max(50, 69 - statistics.high * 5);
  else if (statistics.medium > 0) score = Math.max(70, 89 - statistics.medium * 3);
  else if (statistics.low > 0) score = Math.max(90, 99 - statistics.low);

  const summary = allIssues.length === 0
    ? (lang === "zh" ? "代码审查完成，未发现问题。" : "Code review completed. No issues found.")
    : (lang === "zh"
      ? `发现 ${allIssues.length} 个问题：${statistics.critical} 严重，${statistics.high} 高，${statistics.medium} 中，${statistics.low} 低。`
      : `Found ${allIssues.length} issues: ${statistics.critical} critical, ${statistics.high} high, ${statistics.medium} medium, ${statistics.low} low.`);

  return {
    summary,
    issues: allIssues,
    score,
    statistics,
    duration: Date.now() - startTime,
    usage: {
      inputTokens: totalInput,
      outputTokens: totalOutput,
      totalTokens: totalInput + totalOutput,
      costUsd: totalCost > 0 ? totalCost : undefined,
    },
  };
}
