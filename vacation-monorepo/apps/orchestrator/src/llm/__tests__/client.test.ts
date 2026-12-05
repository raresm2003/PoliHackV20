import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const {
  mockGenerateText,
  mockGoogleModel,
  mockGroqModel,
  mockCreateGoogle,
  mockCreateGroq,
} = vi.hoisted(() => {
  const mockGoogleModel = vi.fn((id: string) => ({
    provider: "google",
    modelId: id,
  }));
  const mockGroqModel = vi.fn((id: string) => ({
    provider: "groq",
    modelId: id,
  }));
  return {
    mockGenerateText: vi.fn(),
    mockGoogleModel,
    mockGroqModel,
    mockCreateGoogle: vi.fn(() => mockGoogleModel),
    mockCreateGroq: vi.fn(() => mockGroqModel),
  };
});

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    generateText: mockGenerateText,
  };
});

vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: mockCreateGoogle,
}));

vi.mock("@ai-sdk/groq", () => ({
  createGroq: mockCreateGroq,
}));

import { APICallError, LoadAPIKeyError, RetryError } from "ai";
import { generateStructured } from "../client.js";

const SampleSchema = z.object({
  city: z.string(),
  days: z.number().int(),
});

describe("generateStructured", () => {
  const envKeys = [
    "GEMINI_MODEL",
    "GROQ_MODEL",
    "GEMINI_API_KEY",
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "GROQ_API_KEY",
    "GROQ_BASE_URL",
  ] as const;
  const savedEnv: Partial<Record<(typeof envKeys)[number], string>> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of envKeys) {
      const prev = savedEnv[key];
      if (prev !== undefined) {
        process.env[key] = prev;
      } else {
        delete process.env[key];
      }
    }
  });

  it("passes GEMINI_API_KEY to createGoogleGenerativeAI and uses AI SDK 7 Output.object", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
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
    expect(mockCreateGoogle).toHaveBeenCalledWith({ apiKey: "test-gemini-key" });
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
    process.env.GROQ_API_KEY = "test-groq-key";
    process.env.GROQ_BASE_URL = "https://api.groq.com/openai/v1";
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
    expect(mockCreateGroq).toHaveBeenCalledWith({
      apiKey: "test-groq-key",
      baseURL: "https://api.groq.com/openai/v1",
    });
    expect(mockGroqModel).toHaveBeenCalledWith("openai/gpt-oss-120b");
    expect(mockGenerateText).toHaveBeenCalledTimes(2);
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringMatching(/provider=groq.*latencyMs=\d+/)
    );

    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("falls back to Groq on 5xx and network errors and respects env model overrides", async () => {
    process.env.GEMINI_MODEL = "gemini-custom";
    process.env.GROQ_MODEL = "groq-custom";
    process.env.GROQ_API_KEY = "test-groq-key";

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

    const api503 = new APICallError({
      message: "Service Unavailable",
      url: "https://generativelanguage.googleapis.com/test",
      requestBodyValues: {},
      statusCode: 503,
      isRetryable: true,
    });
    mockGenerateText
      .mockRejectedValueOnce(api503)
      .mockResolvedValueOnce({ output: { city: "Seville", days: 3 } });

    const result503 = await generateStructured({
      schema: SampleSchema,
      instructions: "Extract",
      prompt: "3 days in Seville",
    });
    expect(result503).toEqual({ city: "Seville", days: 3 });

    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("falls back to Groq on LoadAPIKeyError / 401 / 403 only when GROQ_API_KEY is set", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const loadKeyErr = new LoadAPIKeyError({
      message: "Google Generative AI API key is missing.",
    });

    // Without GROQ_API_KEY: rethrows LoadAPIKeyError
    mockGenerateText.mockRejectedValueOnce(loadKeyErr);
    await expect(
      generateStructured({
        schema: SampleSchema,
        instructions: "Extract",
        prompt: "Lisbon",
      })
    ).rejects.toThrow("Google Generative AI API key is missing.");
    expect(mockGroqModel).not.toHaveBeenCalled();

    // With GROQ_API_KEY: falls back to Groq on LoadAPIKeyError and 401
    process.env.GROQ_API_KEY = "test-groq-key";
    mockGenerateText
      .mockRejectedValueOnce(loadKeyErr)
      .mockResolvedValueOnce({ output: { city: "Madrid", days: 4 } });

    const fallbackRes = await generateStructured({
      schema: SampleSchema,
      instructions: "Extract",
      prompt: "Madrid",
    });
    expect(fallbackRes).toEqual({ city: "Madrid", days: 4 });

    const err401 = new APICallError({
      message: "Invalid API key",
      url: "https://generativelanguage.googleapis.com/test",
      requestBodyValues: {},
      statusCode: 401,
      isRetryable: false,
    });
    mockGenerateText
      .mockRejectedValueOnce(err401)
      .mockResolvedValueOnce({ output: { city: "Rome", days: 3 } });

    const fallback401 = await generateStructured({
      schema: SampleSchema,
      instructions: "Extract",
      prompt: "Rome",
    });
    expect(fallback401).toEqual({ city: "Rome", days: 3 });

    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("rethrows non-retryable 400 client errors without calling Groq", async () => {
    process.env.GROQ_API_KEY = "test-groq-key";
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
