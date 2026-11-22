import Anthropic, { APIConnectionTimeoutError } from "@anthropic-ai/sdk";
import { AiTimeoutError, MissingApiKeyError } from "./errors";
import { buildDetectionPrompt } from "./prompt";
import { detectionJsonSchema } from "./schema";
import type { DetectionImage, GenerateFn, ModelAnswer } from "./types";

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
function createClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new MissingApiKeyError("ANTHROPIC_API_KEY");

  return new Anthropic({ apiKey, timeout: CLAUDE_TIMEOUT_MS, maxRetries: 0 });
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
