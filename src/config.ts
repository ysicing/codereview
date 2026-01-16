/**
 * Configuration loader with fallback chain:
 * 1. Environment variables (ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL)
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
    ANTHROPIC_BASE_URL?: string;
  };
}

export function loadConfig(): Config {
  // 1. Try environment variables first
  const envApiKey = process.env.ANTHROPIC_API_KEY;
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
    try {
      const content = readFileSync(settingsPath, "utf-8");
      const settings: ClaudeSettings = JSON.parse(content);

      // Check for API key in settings
      const settingsApiKey =
        settings.apiKey ||
        settings.env?.ANTHROPIC_API_KEY;

      if (settingsApiKey) {
        return {
          apiKey: settingsApiKey,
          baseUrl: settings.baseUrl || settings.env?.ANTHROPIC_BASE_URL,
        };
      }
    } catch (error) {
      console.error(`Warning: Failed to parse ${settingsPath}:`, error);
    }
  }

  // 3. No configuration found
  console.error(`
Error: No API configuration found.

Please configure one of the following:

Option 1: Set environment variables
  export ANTHROPIC_API_KEY=sk-ant-xxx
  export ANTHROPIC_BASE_URL=https://api.anthropic.com  # optional

Option 2: Create ~/.claude/settings.json
  {
    "apiKey": "sk-ant-xxx",
    "baseUrl": "https://api.anthropic.com"  // optional
  }

  Or with env format:
  {
    "env": {
      "ANTHROPIC_API_KEY": "sk-ant-xxx",
      "ANTHROPIC_BASE_URL": "https://api.anthropic.com"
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
