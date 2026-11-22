import Anthropic, { APIConnectionTimeoutError } from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_MAX_TOKENS,
  CLAUDE_TIMEOUT_MS,
  DEFAULT_CLAUDE_MODEL,
  claudeModel,
  claudeRequest,
  generateWithClaude,
  toModelAnswer,
} from "./claude";
import { AiTimeoutError, MissingApiKeyError } from "./errors";
import { buildDetectionPrompt } from "./prompt";
import { detectionJsonSchema } from "./schema";
import type { DetectionImage } from "./types";

// The SDK is replaced by one that records how it is made and asked, and answers or fails as the test says.
// No test calls the real API.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => ({ ...(await importOriginal<typeof import("@anthropic-ai/sdk")>()), default: vi.fn() }));
const Client = vi.mocked(Anthropic);
const create = vi.fn();

const photo = (data: string, mimeType: DetectionImage["mimeType"] = "image/jpeg"): DetectionImage => ({ data, mimeType });

/** A reply of the Messages API, with only what the code reads. */
const reply = (changes: Record<string, unknown> = {}) =>
  ({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text: '{"items":[]}' }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1566, output_tokens: 419 },
    ...changes,
  }) as unknown as Anthropic.Message;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "a-key-for-tests");
  vi.stubEnv("CLAUDE_MODEL", "");
  Client.mockImplementation(function () {
    return { messages: { create } } as unknown as Anthropic;
  });
  create.mockResolvedValue(reply());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("claudeModel: which model finds the furniture", () => {
  it("is Claude Opus 5.5, the model chosen in the model comparison, when nothing is set", () => {
    expect(DEFAULT_CLAUDE_MODEL).toBe("claude-opus-5-5");
    expect(claudeModel(undefined)).toBe("claude-opus-5-5");
    expect(claudeModel("")).toBe("claude-opus-5-5");
    expect(claudeModel("   ")).toBe("claude-opus-5-5");
  });

  it("is what CLAUDE_MODEL says, so a newer model can be tried without changing the code", () => {
    expect(claudeModel(" claude-test-model ")).toBe("claude-test-model");
  });

  it("reads the setting from the environment when it is not given one", () => {
    vi.stubEnv("CLAUDE_MODEL", "claude-from-env");

    expect(claudeModel()).toBe("claude-from-env");
  });
});

describe("claudeRequest: what is sent for the photos of one room", () => {
  it("is for Claude Opus 5.5 with room for its thinking and the answer, as in the benchmark", () => {
    const request = claudeRequest([photo("AAA")]);

    expect(request.model).toBe("claude-opus-5-5");
    expect(request.max_tokens).toBe(CLAUDE_MAX_TOKENS);
    expect(CLAUDE_MAX_TOKENS).toBe(16_000);
  });

  it("puts every photo first, in order, as base64 with its type, then the instructions", () => {
    const request = claudeRequest([photo("AAA"), photo("BBB", "image/png"), photo("CCC", "image/webp")]);

    expect(request.messages).toHaveLength(1);
    expect(request.messages[0].role).toBe("user");
    expect(request.messages[0].content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAA" } },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "BBB" } },
      { type: "image", source: { type: "base64", media_type: "image/webp", data: "CCC" } },
      { type: "text", text: buildDetectionPrompt(3) },
    ]);
  });

  it("holds the answer to the JSON schema of the detection", () => {
    expect(claudeRequest([photo("AAA")]).output_config).toEqual({
      format: { type: "json_schema", schema: detectionJsonSchema() },
    });
  });

  it("leaves every other setting at its default, as in the benchmark: Claude Opus 5.5 always thinks and refuses sampling settings", () => {
    const request = claudeRequest([photo("AAA")]);

    expect(Object.keys(request).sort()).toEqual(["max_tokens", "messages", "model", "output_config"]);
  });

  it("asks the model it is given", () => {
    expect(claudeRequest([photo("AAA")], "claude-test-model").model).toBe("claude-test-model");
  });
});

describe("toModelAnswer: what Claude said", () => {
  it("is the text of the answer, with no note when Claude finished", () => {
    expect(toModelAnswer(reply())).toEqual({ text: '{"items":[]}', note: undefined, usage: { inputTokens: 1566, outputTokens: 419 } });
  });

  it("skips the thinking, which comes first, and joins the text blocks", () => {
    const answer = toModelAnswer(
      reply({
        content: [
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "text", text: '{"items":' },
          { type: "text", text: "[]}" },
        ],
      }),
    );

    expect(answer.text).toBe('{"items":[]}');
  });

  it("has no text when the reply has none, which the check of the answer then reports as empty", () => {
    expect(toModelAnswer(reply({ content: [{ type: "thinking", thinking: "", signature: "sig" }] })).text).toBe("");
  });

  it("says why when Claude stopped before finishing", () => {
    expect(toModelAnswer(reply({ stop_reason: "max_tokens" })).note).toBe("max_tokens");
  });

  it("says that Claude refused, and why when it says", () => {
    expect(toModelAnswer(reply({ stop_reason: "refusal" })).note).toBe("refusal");
    expect(toModelAnswer(reply({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } })).note).toBe("refusal: cyber");
  });
});

describe("generateWithClaude", () => {
  const images = [photo("AAA"), photo("BBB")];

  it("reports a missing API key before sending anything, and names Claude's key and not Gemini's", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "a-gemini-key-that-is-not-used");

    const error = await generateWithClaude(images).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MissingApiKeyError);
    expect((error as Error).message).toContain("ANTHROPIC_API_KEY");
    expect((error as Error).message).not.toContain("GEMINI_API_KEY");
    expect(Client).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("makes its client with the key, a time limit and none of the SDK's own retries, so one call is one paid request", async () => {
    await generateWithClaude(images);

    expect(Client).toHaveBeenCalledWith({ apiKey: "a-key-for-tests", timeout: CLAUDE_TIMEOUT_MS, maxRetries: 0 });
    expect(CLAUDE_TIMEOUT_MS).toBe(60_000);
  });

  it("sends all the photos in one request and returns the answer with its tokens", async () => {
    const answer = await generateWithClaude(images);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(claudeRequest(images));
    expect(answer).toEqual({ text: '{"items":[]}', note: undefined, usage: { inputTokens: 1566, outputTokens: 419 } });
  });

  it("asks the model that CLAUDE_MODEL names, when it is set", async () => {
    vi.stubEnv("CLAUDE_MODEL", "claude-test-model");

    await generateWithClaude(images);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ model: "claude-test-model" }));
  });

  it("is an AiTimeoutError, which says how long the limit was and keeps what the SDK said, when the call runs out of time", async () => {
    const cause = new APIConnectionTimeoutError();
    create.mockRejectedValue(cause);

    const error = await generateWithClaude(images).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AiTimeoutError);
    expect((error as AiTimeoutError).timeoutMs).toBe(60_000);
    expect((error as AiTimeoutError).cause).toBe(cause);
  });

  it("lets any other failure of the call through as it is, and does not ask again", async () => {
    const failure = new Error("503 overloaded");
    create.mockRejectedValue(failure);

    await expect(generateWithClaude(images)).rejects.toBe(failure);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
