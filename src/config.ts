/**
 * Configuration loader with fallback chain:
 * 1. Environment variables (ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL)
 * 2. ~/.claude/settings.json
 * 3. Exit with error
 */
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  apiKey: string;
  baseUrl?: string;
}

interface ClaudeSettings {
  apiKey?: string;
  baseUrl?: string;
  env?: {
    ANTHROPIC_API_KEY?: string;
    ANTHROPIC_AUTH_TOKEN?: string;
    ANTHROPIC_BASE_URL?: string;
  };
}

export function loadConfig(): Config {
  // 1. Try environment variables first (support both API_KEY and AUTH_TOKEN)
  const envApiKey = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
  const envBaseUrl = process.env.ANTHROPIC_BASE_URL;

  if (envApiKey) {
    return {
      apiKey: envApiKey,
      baseUrl: envBaseUrl,
    };
  }

  // 2. Try ~/.claude/settings.json
  const settingsPath = join(homedir(), ".claude", "settings.json");

  if (existsSync(settingsPath)) {
    let content: string;
    try {
      content = readFileSync(settingsPath, "utf-8");
    } catch (readError) {
      console.error(`Warning: Cannot read ${settingsPath}:`, readError);
      return exitWithConfigError();
    }

    let settings: ClaudeSettings;
    try {
      settings = JSON.parse(content);
    } catch (parseError) {
      console.error(`Error: ${settingsPath} contains invalid JSON.`);
      console.error(`  Parse error: ${(parseError as Error).message}`);
      console.error(`  Please fix the JSON syntax and try again.`);
      process.exit(1);
    }

    // Check for API key in settings (support both field names)
    const settingsApiKey =
      settings.apiKey ||
      settings.env?.ANTHROPIC_API_KEY ||
      settings.env?.ANTHROPIC_AUTH_TOKEN;

    if (settingsApiKey) {
      return {
        apiKey: settingsApiKey,
        baseUrl: settings.baseUrl || settings.env?.ANTHROPIC_BASE_URL,
      };
    }
  }

  // 3. No configuration found
  return exitWithConfigError();
}

function exitWithConfigError(): never {
  console.error(`
Error: No API configuration found.

Please configure one of the following:

Option 1: Set environment variables
  export ANTHROPIC_API_KEY=sk-xxx
  # or
  export ANTHROPIC_AUTH_TOKEN=sk-xxx
  export ANTHROPIC_BASE_URL=https://api.anthropic.com  # optional

Option 2: Create ~/.claude/settings.json
  {
    "env": {
      "ANTHROPIC_AUTH_TOKEN": "sk-xxx",
      "ANTHROPIC_BASE_URL": "https://your-api-endpoint"
    }
  }
`);
  process.exit(1);
}

/**
 * Apply config to environment variables for SDK to use.
 */
export function applyConfig(config: Config): void {
  process.env.ANTHROPIC_API_KEY = config.apiKey;
  if (config.baseUrl) {
    process.env.ANTHROPIC_BASE_URL = config.baseUrl;
  }
}
