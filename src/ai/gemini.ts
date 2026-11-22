import { ApiError, FinishReason, GoogleGenAI, type GenerateContentResponse } from "@google/genai";
import { AiTimeoutError, MissingApiKeyError } from "./errors";
import { buildLayoutPrompt } from "./layout-prompt";
import { layoutJsonSchema } from "./layout-schema";
import type { GenerateLayoutFn, LayoutRequest, ModelAnswer } from "./types";

// Gemini makes the layouts. The furniture detection is Claude's (claude.ts), chosen in the model comparison (US-04).
// These two errors moved to errors.ts, since both providers throw them; they are still exported from here.
export { AiTimeoutError, MissingApiKeyError };

const DEFAULT_MODEL = "gemini-3.1-pro-preview";

// A layout is a longer piece of thinking than a list of what is in a photo: on the first real runs (US-21) two
// of three layout calls did not finish in 60 s, and Gemini answered 504 DEADLINE_EXCEEDED, since the SDK sends
// the timeout to the server as its deadline. So layouts have their own, longer, deadline.
export const DEFAULT_LAYOUT_TIMEOUT_S = 120;
/** The shortest and the longest deadline that can be asked for. The longest makes four calls one after the other, which is what a request may need, fit in 10 minutes. */
export const MIN_LAYOUT_TIMEOUT_S = 10;
export const MAX_LAYOUT_TIMEOUT_S = 150;

/**
 * The deadline of one layout call, in milliseconds: GEMINI_LAYOUT_TIMEOUT_S if it is a whole number of
 * seconds from 10 to 150, else 120 s. Nothing, or white space, is no number in that range (0 and NaN).
 */
export function getLayoutTimeoutMs(value = process.env.GEMINI_LAYOUT_TIMEOUT_S): number {
  const seconds = Number(value);
  const valid = Number.isInteger(seconds) && seconds >= MIN_LAYOUT_TIMEOUT_S && seconds <= MAX_LAYOUT_TIMEOUT_S;
  return (valid ? seconds : DEFAULT_LAYOUT_TIMEOUT_S) * 1000;
}

/** Whether a failed call was one that ran out of time: Gemini's own 504 (or 408), or the request being cut off here. */
export function isDeadlineExceeded(error: unknown): boolean {
  if (error instanceof ApiError) return error.status === 504 || error.status === 408;
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/** The Gemini client. The SDK is left without its own HTTP retries, so one call is exactly one paid request. */
function createClient(timeoutMs: number): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new MissingApiKeyError("GEMINI_API_KEY");

  return new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: timeoutMs },
  });
}

/** What Gemini answered, as the layout call returns it: the text, why it may be unusable, and the tokens used. */
function toModelAnswer(response: GenerateContentResponse): ModelAnswer {
  const finishReason = response.candidates?.[0]?.finishReason;
  const note =
    response.promptFeedback?.blockReason ??
    (finishReason && finishReason !== FinishReason.STOP
      ? finishReason
      : undefined);
  const usage = response.usageMetadata;

  return {
    text: response.text,
    note,
    usage: {
      inputTokens: usage?.promptTokenCount ?? 0,
      outputTokens:
        (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
    },
  };
}

/** What goes into a layout request: the instructions, with the room and the furniture in them, and the style. There are no photos. */
export function layoutRequestParts(request: LayoutRequest) {
  const { style, alongside, avoid } = request;
  return [{ text: buildLayoutPrompt(request.description, request.feedback, { style, alongside, avoid }) }];
}

/**
 * Asks Gemini for a layout of the furniture of a room and returns its raw answer. It is exactly one
 * paid request, since the SDK is left without its own HTTP retries. It has the longer deadline of layouts, and a call that runs
 * out of time throws an AiTimeoutError. A layout asked for in a style must come with a description,
 * so the schema says so; an answer is still accepted without one (see `parseLayoutAnswer`).
 */
export const generateLayoutWithGemini: GenerateLayoutFn = async (request) => {
  const timeoutMs = getLayoutTimeoutMs();
  const ai = createClient(timeoutMs);
  try {
    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || DEFAULT_MODEL,
      contents: [{ role: "user", parts: layoutRequestParts(request) }],
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: layoutJsonSchema({ withDescription: request.style !== undefined }),
      },
    });
    return toModelAnswer(response);
  } catch (error) {
    throw isDeadlineExceeded(error) ? new AiTimeoutError(timeoutMs, { cause: error }) : error;
  }
};
