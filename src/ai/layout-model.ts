import { describeClaudeLayoutSettings, claudeLayoutSettings, generateLayoutWithClaude } from "./claude";
import { generateLayoutWithGemini } from "./gemini";
import type { GenerateLayoutFn } from "./types";

// Which AI makes the layouts. Claude Opus 5.5 since Nov 23, 2026 (claude.ts); LAYOUT_PROVIDER=gemini goes back to
// Gemini (gemini.ts) without a change of code.

export type LayoutProvider = "claude" | "gemini";

/** The AI that makes the layouts: LAYOUT_PROVIDER if it is "gemini", else Claude. */
export function layoutProvider(value = process.env.LAYOUT_PROVIDER): LayoutProvider {
  return value?.trim().toLowerCase() === "gemini" ? "gemini" : "claude";
}

/** The model that makes the layouts, in words, for the layout script. */
export function describeLayoutModel(provider = layoutProvider()): string {
  return provider === "gemini" ? `Gemini (${process.env.GEMINI_MODEL || "gemini-3.1-pro-preview"})` : `Claude (${describeClaudeLayoutSettings(claudeLayoutSettings())})`;
}

/** One layout call to the AI that LAYOUT_PROVIDER chooses, read on every call, so a change of .env.local needs no new code. */
export const generateLayoutWithAi: GenerateLayoutFn = (request) =>
  (layoutProvider() === "gemini" ? generateLayoutWithGemini : generateLayoutWithClaude)(request);
