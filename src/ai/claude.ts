import Anthropic, { APIConnectionTimeoutError, APIError, BadRequestError, RateLimitError } from "@anthropic-ai/sdk";
import { AiTimeoutError, MissingApiKeyError } from "./errors";
import { buildLayoutPrompt } from "./layout-prompt";
import { claudeLayoutJsonSchema } from "./layout-schema";
import { getLayoutTimeoutMs } from "./layout-timeout";
import { buildDetectionPrompt } from "./prompt";
import { detectionJsonSchema } from "./schema";
import type { DetectionImage, GenerateFn, GenerateLayoutFn, LayoutRequest, ModelAnswer } from "./types";

// Claude finds the furniture in the photos and estimates its size. Claude Opus 5.5 was chosen for this in the model
// comparison (US-04): as accurate as Gemini 4 Argon (95% ranges almost the same), but 4.5 s per photo against 54 s.
// The request is the one the benchmark sent (detect_furniture.py): the photos, then the prompt, with the answer
// held to a JSON schema, and every setting left at its default (no `thinking`, `effort` or sampling parameters:
// Claude Opus 5.5 always thinks, and refuses `temperature` and `top_p`).

/** The model of the benchmark. `CLAUDE_MODEL` replaces it, so a newer one can be tried without a change of code. */
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

/** Claude Opus 5.5 thinks before it answers, and that thinking comes out of `max_tokens`: the JSON needs room after it. The benchmark used the same number. */
export const CLAUDE_MAX_TOKENS = 16_000;

/** The slowest answers of the benchmark took a few seconds; this only keeps a call from hanging. */
export const CLAUDE_TIMEOUT_MS = 60_000;

/** The model to ask: `CLAUDE_MODEL` if it is set, else Claude Opus 5.5. */
export const claudeModel = (value = process.env.CLAUDE_MODEL): string => value?.trim() || DEFAULT_CLAUDE_MODEL;

/** What is sent for the photos of one room: every photo, then the instructions, and the shape the answer must have. */
export function claudeRequest(images: DetectionImage[], model = claudeModel()): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model,
    max_tokens: CLAUDE_MAX_TOKENS,
    messages: [
      {
        role: "user",
        content: [
          ...images.map((image) => ({
            type: "image" as const,
            source: { type: "base64" as const, media_type: image.mimeType, data: image.data },
          })),
          { type: "text" as const, text: buildDetectionPrompt(images.length) },
        ],
      },
    ],
    output_config: { format: { type: "json_schema", schema: detectionJsonSchema() } },
  };
}

/**
 * What Claude answered: the text, why it may be unusable (it stopped for another reason than finishing,
 * such as a refusal or running out of tokens), and the tokens used, thinking included.
 */
export function toModelAnswer(message: Anthropic.Message): ModelAnswer {
  // The thinking comes before the answer in `content`, so the text blocks are joined and the rest is left out.
  const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  const reason = message.stop_reason;
  const category = message.stop_details?.category;
  const note = reason && reason !== "end_turn" ? (reason === "refusal" && category ? `refusal: ${category}` : reason) : undefined;
  return {
    text,
    note,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
  };
}

/** The Claude client. The SDK is left without its own HTTP retries, so one call is exactly one paid request. */
function createClient(timeoutMs = CLAUDE_TIMEOUT_MS): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new MissingApiKeyError("ANTHROPIC_API_KEY");

  return new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 0 });
}

/**
 * Sends the photos of one room to Claude and returns its raw answer. One call here is exactly one paid
 * request. A call that runs out of time throws an AiTimeoutError; any other failure of the call is thrown as it is.
 */
export const generateWithClaude: GenerateFn = async (images) => {
  const client = createClient();
  try {
    return toModelAnswer(await client.messages.create(claudeRequest(images)));
  } catch (error) {
    throw error instanceof APIConnectionTimeoutError ? new AiTimeoutError(CLAUDE_TIMEOUT_MS, { cause: error }) : error;
  }
};

// ----- Layouts -----
//
// Since Nov 23, 2026 Claude Opus 5.5 makes the layouts too, in place of Gemini (whose prepaid credit had run out, and
// whose layout calls took over a minute). The prompt and the shape of the answer are the ones Gemini had
// (layout-prompt.ts, layout-schema.ts), and the answer is checked and fixed in the same way (layout.ts). What is
// different is how fast it is asked to be: a layout is a short answer, and the app checks it and fixes small mistakes
// itself, so the model is asked to think little (effort "low", where the default of Claude Opus 5.5 is "medium") and
// to write fast (fast mode: the same model, up to 2.5 times the output speed, at twice the price per token).

export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];
export type ClaudeSpeed = "fast" | "standard";

/** How a layout is asked for: the model, how hard it thinks, and whether in fast mode. */
export type ClaudeLayoutSettings = { model: string; effort: ClaudeEffort; speed: ClaudeSpeed };

export const DEFAULT_LAYOUT_EFFORT: ClaudeEffort = "low";
export const DEFAULT_LAYOUT_SPEED: ClaudeSpeed = "fast";

/**
 * The settings of a layout call: CLAUDE_LAYOUT_MODEL (else CLAUDE_MODEL, else Claude Opus 5.5), CLAUDE_LAYOUT_EFFORT
 * (one of the five levels, else "low") and CLAUDE_LAYOUT_SPEED ("standard" turns fast mode off; anything else keeps it on).
 */
export function claudeLayoutSettings(env: Record<string, string | undefined> = process.env): ClaudeLayoutSettings {
  const effort = env.CLAUDE_LAYOUT_EFFORT?.trim().toLowerCase();
  return {
    model: claudeModel(env.CLAUDE_LAYOUT_MODEL?.trim() || env.CLAUDE_MODEL),
    effort: CLAUDE_EFFORTS.find((level) => level === effort) ?? DEFAULT_LAYOUT_EFFORT,
    speed: env.CLAUDE_LAYOUT_SPEED?.trim().toLowerCase() === "standard" ? "standard" : DEFAULT_LAYOUT_SPEED,
  };
}

/** The settings in words, for the layout script: "claude-opus-5-5, effort low, fast mode". */
export const describeClaudeLayoutSettings = ({ model, effort, speed }: ClaudeLayoutSettings) =>
  `${model}, effort ${effort}, ${speed === "fast" ? "fast mode" : "standard speed"}`;

/**
 * What is sent to Claude for one layout: the instructions, with the room and the furniture in them, and the style,
 * as one text (there are no photos), and the shape the answer must have. A layout asked for in a style must come
 * with a description, so the schema says so; an answer is still accepted without one (see `parseLayoutAnswer`).
 */
export function claudeLayoutRequest(request: LayoutRequest, settings: ClaudeLayoutSettings = claudeLayoutSettings()): Anthropic.MessageCreateParamsNonStreaming {
  const { style, alongside, avoid } = request;
  return {
    model: settings.model,
    max_tokens: CLAUDE_MAX_TOKENS,
    messages: [{ role: "user", content: buildLayoutPrompt(request.description, request.feedback, { style, alongside, avoid }) }],
    output_config: {
      effort: settings.effort,
      format: { type: "json_schema", schema: claudeLayoutJsonSchema({ withDescription: style !== undefined }) },
    },
    ...(settings.speed === "fast" ? { speed: "fast" as const } : {}),
  };
}

/**
 * Whether a call in fast mode was refused in a way that the same call at standard speed may not be: fast mode has a
 * rate limit of its own (429), and a model or an account without fast mode answers 400. Neither is a paid request.
 */
export const fastModeRefused = (error: unknown) => error instanceof RateLimitError || error instanceof BadRequestError;

/**
 * Asks Claude for a layout of the furniture of a room and returns its raw answer. It has the deadline of layouts
 * (`getLayoutTimeoutMs`), and a call that runs out of time throws an AiTimeoutError. In fast mode a refusal of the fast
 * mode itself (`fastModeRefused`) is asked once more at standard speed, so a layout is never lost to it; that refusal
 * was not a paid request, so this is still one paid request at most.
 */
export const generateLayoutWithClaude: GenerateLayoutFn = async (request) => {
  const timeoutMs = getLayoutTimeoutMs();
  const client = createClient(timeoutMs);
  const settings = claudeLayoutSettings();
  const send = async (chosen: ClaudeLayoutSettings) => {
    try {
      return toModelAnswer(await client.messages.create(claudeLayoutRequest(request, chosen)));
    } catch (error) {
      throw error instanceof APIConnectionTimeoutError ? new AiTimeoutError(timeoutMs, { cause: error }) : error;
    }
  };

  try {
    return await send(settings);
  } catch (error) {
    if (settings.speed !== "fast" || !fastModeRefused(error)) throw error;
    console.warn(`[layout] fast mode was refused (${(error as APIError).status}), so the layout is asked for at standard speed.`);
    return send({ ...settings, speed: "standard" });
  }
};
