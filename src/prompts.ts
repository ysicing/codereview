/**
 * Prompt loader utility for loading prompts from external files.
 * Supports multiple languages via directory structure.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Prompts directory relative to src/
const PROMPTS_DIR = join(__dirname, "..", "prompts");

// Supported languages
export type PromptLang = "en" | "zh";

// Default language
const DEFAULT_LANG: PromptLang = "en";

// Cache for loaded prompts (key: "lang/name")
const promptCache = new Map<string, string>();

/**
 * Load a prompt from the prompts directory.
 * @param name - Name of the prompt file (without extension)
 * @param lang - Language code (default: "en")
 * @returns The prompt content
 */
export function loadPrompt(name: string, lang: PromptLang = DEFAULT_LANG): string {
  const cacheKey = `${lang}/${name}`;

  // Check cache first
  if (promptCache.has(cacheKey)) {
    return promptCache.get(cacheKey)!;
  }

  const filePath = join(PROMPTS_DIR, lang, `${name}.txt`);
  try {
    const content = readFileSync(filePath, "utf-8");
    promptCache.set(cacheKey, content);
    return content;
  } catch (err) {
    // Fallback to English if translation not found
    if (lang !== DEFAULT_LANG) {
      console.error(`Warning: Prompt "${name}" not found for lang "${lang}", falling back to "${DEFAULT_LANG}"`);
      return loadPrompt(name, DEFAULT_LANG);
    }
    throw new Error(`Failed to load prompt "${name}" from ${filePath}: ${(err as Error).message}`);
  }
}

/**
 * Clear the prompt cache. Useful for testing or hot-reloading.
 */
export function clearPromptCache(): void {
  promptCache.clear();
}

/**
 * Get the prompts directory path.
 */
export function getPromptsDir(): string {
  return PROMPTS_DIR;
}

/**
 * Check if a prompt exists for a given language.
 */
export function promptExists(name: string, lang: PromptLang = DEFAULT_LANG): boolean {
  const filePath = join(PROMPTS_DIR, lang, `${name}.txt`);
  try {
    readFileSync(filePath, "utf-8");
    return true;
  } catch {
    return false;
  }
}
