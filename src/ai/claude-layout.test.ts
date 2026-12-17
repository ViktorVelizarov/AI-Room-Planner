import Anthropic, { APIConnectionTimeoutError, BadRequestError, InternalServerError, RateLimitError } from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { typicalItem } from "../shared/furniture";
import {
  CLAUDE_MAX_TOKENS,
  DEFAULT_LAYOUT_EFFORT,
  DEFAULT_LAYOUT_SPEED,
  claudeLayoutRequest,
  claudeLayoutSettings,
  describeClaudeLayoutSettings,
  generateLayoutWithClaude,
} from "./claude";
import { AiTimeoutError, MissingApiKeyError } from "./errors";
import { generateLayout } from "./layout";
import { describeLayoutModel, generateLayoutWithAi, layoutProvider } from "./layout-model";
import { buildLayoutPrompt } from "./layout-prompt";
import { claudeLayoutJsonSchema, layoutJsonSchema } from "./layout-schema";
import type { LayoutRequest } from "./types";

// Claude Opus 5.5 makes the layouts since Nov 23, 2026, asked to think little and to write fast. The SDK is replaced
// by one that records how it is made and asked, and answers or fails as the test says. No test calls the real API.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => ({ ...(await importOriginal<typeof import("@anthropic-ai/sdk")>()), default: vi.fn() }));
const Client = vi.mocked(Anthropic);
const create = vi.fn();

const sofa = { ...typicalItem("sofa"), width_cm: 200, depth_cm: 90 };
const table = { ...typicalItem("coffee_table"), width_cm: 100, depth_cm: 60 };
const description = { room: { width_m: 5, length_m: 4, height_m: 2.5 }, furniture: [sofa, table] };

/** A layout of the room above that is fine: the sofa against the back wall, the table in front of it. */
const answerText = (withDescription = true) =>
  JSON.stringify({
    ...(withDescription ? { description: "The sofa looks across the room." } : {}),
    pieces: [
      { index: 0, label: "sofa", x_m: 0, z_m: -1.5, rotation_deg: 0 },
      { index: 1, label: "coffee_table", x_m: 0, z_m: -0.3, rotation_deg: 0 },
    ],
  });

/** A reply of the Messages API, with only what the code reads. */
const reply = (text = answerText()) =>
  ({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 3000, output_tokens: 400 },
  }) as unknown as Anthropic.Message;

const rateLimited = () => new RateLimitError(429, { type: "error", error: { type: "rate_limit_error", message: "fast mode limit" } }, "429 fast mode limit", new Headers());
const badRequest = () => new BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message: "speed is not supported" } }, "400 speed", new Headers());

const SETTINGS = ["CLAUDE_MODEL", "CLAUDE_LAYOUT_MODEL", "CLAUDE_LAYOUT_EFFORT", "CLAUDE_LAYOUT_SPEED", "LAYOUT_PROVIDER", "LAYOUT_TIMEOUT_S", "GEMINI_LAYOUT_TIMEOUT_S"];

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "a-key-for-tests");
  for (const name of SETTINGS) vi.stubEnv(name, "");
  Client.mockImplementation(function () {
    return { messages: { create } } as unknown as Anthropic;
  });
  create.mockResolvedValue(reply());
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("claudeLayoutSettings: how a layout is asked for", () => {
  it("is Claude Opus 5.5, thinking little and writing fast, when nothing is set", () => {
    expect(DEFAULT_LAYOUT_EFFORT).toBe("low");
    expect(DEFAULT_LAYOUT_SPEED).toBe("fast");
    expect(claudeLayoutSettings({})).toEqual({ model: "claude-opus-5-5", effort: "low", speed: "fast" });
  });

  it("takes the model of CLAUDE_LAYOUT_MODEL, else that of CLAUDE_MODEL, which the detection uses too", () => {
    expect(claudeLayoutSettings({ CLAUDE_MODEL: "claude-a" }).model).toBe("claude-a");
    expect(claudeLayoutSettings({ CLAUDE_MODEL: "claude-a", CLAUDE_LAYOUT_MODEL: "claude-b" }).model).toBe("claude-b");
    expect(claudeLayoutSettings({ CLAUDE_MODEL: "claude-a", CLAUDE_LAYOUT_MODEL: "  " }).model).toBe("claude-a");
  });

  it("takes any of the five efforts, in any case, and keeps low for anything else", () => {
    for (const effort of ["low", "medium", "high", "xhigh", "max"]) expect(claudeLayoutSettings({ CLAUDE_LAYOUT_EFFORT: effort }).effort).toBe(effort);
    expect(claudeLayoutSettings({ CLAUDE_LAYOUT_EFFORT: " High " }).effort).toBe("high");
    for (const effort of ["", "fast", "minimal", "none"]) expect(claudeLayoutSettings({ CLAUDE_LAYOUT_EFFORT: effort }).effort).toBe("low");
  });

  it("turns fast mode off only for CLAUDE_LAYOUT_SPEED=standard", () => {
    expect(claudeLayoutSettings({ CLAUDE_LAYOUT_SPEED: "standard" }).speed).toBe("standard");
    expect(claudeLayoutSettings({ CLAUDE_LAYOUT_SPEED: " Standard " }).speed).toBe("standard");
    for (const speed of ["", "fast", "slow", "off"]) expect(claudeLayoutSettings({ CLAUDE_LAYOUT_SPEED: speed }).speed).toBe("fast");
  });

  it("says them in words", () => {
    expect(describeClaudeLayoutSettings({ model: "claude-opus-5-5", effort: "low", speed: "fast" })).toBe("claude-opus-5-5, effort low, fast mode");
    expect(describeClaudeLayoutSettings({ model: "claude-x", effort: "high", speed: "standard" })).toBe("claude-x, effort high, standard speed");
  });
});

describe("claudeLayoutRequest: what is sent for one layout", () => {
  const fast = { model: "claude-opus-5-5", effort: "low", speed: "fast" } as const;

  it("is the prompt of the layouts, as one text, with the style and what it is to differ from", () => {
    const request: LayoutRequest = { description, style: "cosy", alongside: ["work"], feedback: "Piece 1 is missing." };

    const sent = claudeLayoutRequest(request, fast);

    expect(sent.messages).toEqual([{ role: "user", content: buildLayoutPrompt(description, "Piece 1 is missing.", { style: "cosy", alongside: ["work"], avoid: undefined }) }]);
    expect(sent.model).toBe("claude-opus-5-5");
    expect(sent.max_tokens).toBe(CLAUDE_MAX_TOKENS);
  });

  it("asks for low effort and fast mode, and no thinking or sampling settings, which Claude Opus 5.5 refuses", () => {
    const sent = claudeLayoutRequest({ description, style: "cosy" }, fast);

    expect(sent.output_config?.effort).toBe("low");
    expect(sent.speed).toBe("fast");
    expect(sent).not.toHaveProperty("thinking");
    expect(sent).not.toHaveProperty("temperature");
    expect(sent).not.toHaveProperty("top_p");
  });

  it("leaves speed out at standard speed", () => {
    expect(claudeLayoutRequest({ description }, { ...fast, speed: "standard" })).not.toHaveProperty("speed");
  });

  it("holds the answer to the schema of a layout, with the description required for a style, and without the limits on numbers that Claude does not accept", () => {
    const styled = claudeLayoutRequest({ description, style: "work" }, fast).output_config?.format;
    const plain = claudeLayoutRequest({ description }, fast).output_config?.format;

    expect(styled).toEqual({ type: "json_schema", schema: claudeLayoutJsonSchema({ withDescription: true }) });
    expect(plain).toEqual({ type: "json_schema", schema: claudeLayoutJsonSchema() });
    const text = JSON.stringify(styled);
    for (const limit of ['"minimum"', '"maximum"']) expect(text).not.toContain(limit);
    // Only the limits are gone: the rest is the schema Gemini had.
    expect(JSON.stringify(layoutJsonSchema({ withDescription: true }))).toContain('"minimum"');
    expect(text).toContain('"additionalProperties":false');
    expect((styled as unknown as { schema: { required: string[] } }).schema.required).toEqual(["description", "pieces"]);
  });
});

describe("generateLayoutWithClaude", () => {
  const request: LayoutRequest = { description, style: "spacious", alongside: ["cosy", "work"] };

  it("reports a missing API key before sending anything", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");

    await expect(generateLayoutWithClaude(request)).rejects.toBeInstanceOf(MissingApiKeyError);
    expect(create).not.toHaveBeenCalled();
  });

  it("makes its client with the deadline of layouts and none of the SDK's own retries, so one call is one paid request", async () => {
    await generateLayoutWithClaude(request);
    vi.stubEnv("LAYOUT_TIMEOUT_S", "45");
    await generateLayoutWithClaude(request);

    expect(Client).toHaveBeenNthCalledWith(1, { apiKey: "a-key-for-tests", timeout: 120_000, maxRetries: 0 });
    expect(Client).toHaveBeenNthCalledWith(2, { apiKey: "a-key-for-tests", timeout: 45_000, maxRetries: 0 });
  });

  it("sends one request, low effort and fast, and returns the text of the answer without the thinking, with its tokens", async () => {
    const answer = await generateLayoutWithClaude(request);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(claudeLayoutRequest(request, { model: "claude-opus-5-5", effort: "low", speed: "fast" }));
    expect(answer).toEqual({ text: answerText(), note: undefined, usage: { inputTokens: 3000, outputTokens: 400 } });
  });

  it("follows the settings of the environment", async () => {
    vi.stubEnv("CLAUDE_LAYOUT_MODEL", "claude-sonnet-5-5");
    vi.stubEnv("CLAUDE_LAYOUT_EFFORT", "medium");
    vi.stubEnv("CLAUDE_LAYOUT_SPEED", "standard");

    await generateLayoutWithClaude(request);

    const sent = create.mock.calls[0][0];
    expect(sent).toMatchObject({ model: "claude-sonnet-5-5", output_config: { effort: "medium" } });
    expect(sent).not.toHaveProperty("speed");
  });

  it.each([
    ["its own rate limit (429)", rateLimited],
    ["a model or an account without it (400)", badRequest],
  ])("asks once more at standard speed when fast mode is refused for %s, and says so in the log", async (_name, refusal) => {
    create.mockRejectedValueOnce(refusal()).mockResolvedValueOnce(reply());

    const answer = await generateLayoutWithClaude(request);

    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0][0]).toHaveProperty("speed", "fast");
    expect(create.mock.calls[1][0]).not.toHaveProperty("speed");
    expect(create.mock.calls[1][0]).toEqual(claudeLayoutRequest(request, { model: "claude-opus-5-5", effort: "low", speed: "standard" }));
    expect(answer.text).toBe(answerText());
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/^\[layout\] fast mode was refused \((429|400)\), so the layout is asked for at standard speed\.$/));
  });

  it("lets the failure of the second try through, and does not try a third time", async () => {
    const second = badRequest();
    create.mockRejectedValueOnce(rateLimited()).mockRejectedValueOnce(second);

    await expect(generateLayoutWithClaude(request)).rejects.toBe(second);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("does not ask again at standard speed for a refusal when fast mode is off", async () => {
    vi.stubEnv("CLAUDE_LAYOUT_SPEED", "standard");
    const refusal = rateLimited();
    create.mockRejectedValue(refusal);

    await expect(generateLayoutWithClaude(request)).rejects.toBe(refusal);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("does not ask again for a failure that is not about fast mode, such as an outage", async () => {
    const outage = new InternalServerError(500, { type: "error", error: { type: "api_error", message: "down" } }, "500 down", new Headers());
    create.mockRejectedValue(outage);

    await expect(generateLayoutWithClaude(request)).rejects.toBe(outage);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("is an AiTimeoutError, with the deadline of layouts, when the call runs out of time, also at standard speed after a refusal", async () => {
    const cause = new APIConnectionTimeoutError();
    create.mockRejectedValueOnce(cause);
    const first = await generateLayoutWithClaude(request).catch((e: unknown) => e);
    create.mockRejectedValueOnce(rateLimited()).mockRejectedValueOnce(cause);
    const second = await generateLayoutWithClaude(request).catch((e: unknown) => e);

    for (const error of [first, second]) {
      expect(error).toBeInstanceOf(AiTimeoutError);
      expect((error as AiTimeoutError).timeoutMs).toBe(120_000);
      expect((error as AiTimeoutError).cause).toBe(cause);
    }
  });

  it("says why when Claude stopped before finishing, so that the check of the answer can tell it back", async () => {
    create.mockResolvedValue({ ...reply('{"pieces":['), stop_reason: "max_tokens" });

    expect((await generateLayoutWithClaude(request)).note).toBe("max_tokens");
  });
});

describe("layoutProvider: which AI makes the layouts", () => {
  it("is Claude, unless LAYOUT_PROVIDER says gemini", () => {
    expect(layoutProvider(undefined)).toBe("claude");
    expect(layoutProvider("")).toBe("claude");
    expect(layoutProvider("claude")).toBe("claude");
    expect(layoutProvider("openai")).toBe("claude");
    expect(layoutProvider("gemini")).toBe("gemini");
    expect(layoutProvider(" Gemini ")).toBe("gemini");
  });

  it("says the model in words, for the layout script", () => {
    expect(describeLayoutModel("claude")).toBe("Claude (claude-opus-5-5, effort low, fast mode)");
    vi.stubEnv("GEMINI_MODEL", "");
    expect(describeLayoutModel("gemini")).toBe("Gemini (gemini-3.1-pro-preview)");
  });

  it("sends a layout to Claude by default, and to Gemini, and not Claude, with LAYOUT_PROVIDER=gemini", async () => {
    await generateLayoutWithAi({ description });
    expect(create).toHaveBeenCalledTimes(1);

    vi.stubEnv("LAYOUT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_API_KEY", "");
    await expect(generateLayoutWithAi({ description })).rejects.toThrow(/GEMINI_API_KEY/);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("is what generateLayout asks when it is not given another way to ask: Claude, whose answer is checked as Gemini's was", async () => {
    const result = await generateLayout(description);

    expect(create).toHaveBeenCalledTimes(1);
    expect(result.poses).toEqual([
      { x_m: 0, z_m: -1.5, rotation_deg: 0 },
      { x_m: 0, z_m: -0.3, rotation_deg: 0 },
    ]);
    expect(result.usage).toEqual({ inputTokens: 3000, outputTokens: 400 });
  });

  it("asks once more when an answer from Claude is not a layout, as for Gemini, since the numbers are not limited in what Claude is sent", async () => {
    const outside = JSON.stringify({ pieces: [{ index: 0, label: "sofa", x_m: 40, z_m: 0, rotation_deg: 0 }, { index: 1, label: "coffee_table", x_m: 0, z_m: -0.3, rotation_deg: 0 }] });
    create.mockResolvedValueOnce(reply(outside)).mockResolvedValueOnce(reply(answerText(false)));

    const result = await generateLayout(description);

    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][0].messages[0].content).toContain("x_m");
    expect(result.attempts).toBe(2);
  });
});
