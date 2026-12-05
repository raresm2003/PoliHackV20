import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { mockGenerateText, mockGoogleModel, mockGroqModel } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
  mockGoogleModel: vi.fn((id: string) => ({ provider: "google", modelId: id })),
  mockGroqModel: vi.fn((id: string) => ({ provider: "groq", modelId: id })),
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    generateText: mockGenerateText,
  };
});

vi.mock("@ai-sdk/google", () => ({
  google: mockGoogleModel,
}));

vi.mock("@ai-sdk/groq", () => ({
  groq: mockGroqModel,
}));

import { APICallError, RetryError } from "ai";
import { generateStructured } from "../client.js";

const SampleSchema = z.object({
  city: z.string(),
  days: z.number().int(),
});

describe("generateStructured", () => {
  const originalGeminiModel = process.env.GEMINI_MODEL;
  const originalGroqModel = process.env.GROQ_MODEL;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.GEMINI_MODEL;
    delete process.env.GROQ_MODEL;
  });

  afterEach(() => {
    if (originalGeminiModel !== undefined) {
      process.env.GEMINI_MODEL = originalGeminiModel;
    } else {
      delete process.env.GEMINI_MODEL;
    }
    if (originalGroqModel !== undefined) {
      process.env.GROQ_MODEL = originalGroqModel;
    } else {
      delete process.env.GROQ_MODEL;
    }
  });

  it("calls AI SDK 7 generateText with instructions, prompt, and Output.object on Gemini primary", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    mockGenerateText.mockResolvedValueOnce({
      output: { city: "Lisbon", days: 4 },
    });

    const result = await generateStructured({
      schema: SampleSchema,
      instructions: "Extract trip details.",
      prompt: "4 days in Lisbon",
    });

    expect(result).toEqual({ city: "Lisbon", days: 4 });
    expect(mockGoogleModel).toHaveBeenCalledWith("gemini-2.5-flash");
    expect(mockGroqModel).not.toHaveBeenCalled();

    const callArg = mockGenerateText.mock.calls[0]?.[0];
    expect(callArg).toMatchObject({
      model: { provider: "google", modelId: "gemini-2.5-flash" },
      instructions: "Extract trip details.",
      prompt: "4 days in Lisbon",
    });
    expect(callArg).not.toHaveProperty("system");
    expect(callArg.output?.name).toBe("object");
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringMatching(/provider=google.*latencyMs=\d+/)
    );
    infoSpy.mockRestore();
  });

  it("falls back once to Groq on HTTP 429 wrapped in RetryError", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const api429 = new APICallError({
      message: "Too Many Requests",
      url: "https://generativelanguage.googleapis.com/test",
      requestBodyValues: {},
      statusCode: 429,
      isRetryable: true,
    });
    const retryErr = new RetryError({
      message: "Failed after 3 attempts",
      reason: "maxRetriesExceeded",
      errors: [api429],
    });

    mockGenerateText
      .mockRejectedValueOnce(retryErr)
      .mockResolvedValueOnce({ output: { city: "Porto", days: 3 } });

    const result = await generateStructured({
      schema: SampleSchema,
      instructions: "Extract trip details.",
      prompt: "3 days in Porto",
    });

    expect(result).toEqual({ city: "Porto", days: 3 });
    expect(mockGoogleModel).toHaveBeenCalledWith("gemini-2.5-flash");
    expect(mockGroqModel).toHaveBeenCalledWith("openai/gpt-oss-120b");
    expect(mockGenerateText).toHaveBeenCalledTimes(2);
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringMatching(/provider=groq.*latencyMs=\d+/)
    );

    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("falls back to Groq on network errors and respects env model overrides", async () => {
    process.env.GEMINI_MODEL = "gemini-custom";
    process.env.GROQ_MODEL = "groq-custom";

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const networkErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNRESET"), {
        code: "ECONNRESET",
      }),
    });

    mockGenerateText
      .mockRejectedValueOnce(networkErr)
      .mockResolvedValueOnce({ output: { city: "Valencia", days: 5 } });

    const result = await generateStructured({
      schema: SampleSchema,
      instructions: "Extract",
      prompt: "5 days in Valencia",
    });

    expect(result).toEqual({ city: "Valencia", days: 5 });
    expect(mockGoogleModel).toHaveBeenCalledWith("gemini-custom");
    expect(mockGroqModel).toHaveBeenCalledWith("groq-custom");

    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("rethrows non-retryable client errors without calling Groq", async () => {
    const badRequestErr = new APICallError({
      message: "Bad Request",
      url: "https://generativelanguage.googleapis.com/test",
      requestBodyValues: {},
      statusCode: 400,
      isRetryable: false,
    });

    mockGenerateText.mockRejectedValueOnce(badRequestErr);

    await expect(
      generateStructured({
        schema: SampleSchema,
        instructions: "Extract",
        prompt: "Bad prompt",
      })
    ).rejects.toThrow("Bad Request");

    expect(mockGroqModel).not.toHaveBeenCalled();
  });
});
