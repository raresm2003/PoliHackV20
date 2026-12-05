import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import {
  APICallError,
  LoadAPIKeyError,
  Output,
  RetryError,
  generateText,
  type FlexibleSchema,
} from "ai";
import { z } from "zod";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EPIPE",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ECONNABORTED",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

const QUOTA_OR_RATE_LIMIT_RE =
  /\b429\b|too many requests|rate[- _]?limit|quota|resource_exhausted|exceeded.*limit/i;

const NETWORK_MESSAGE_RE =
  /fetch failed|network\s*(error|timeout|failure)|socket hang up|econnreset|econnrefused|enotfound|etimedout|eai_again|enetunreach|ehostunreach|timed out/i;

const AUTH_OR_MISSING_KEY_RE =
  /api key is missing|invalid api key|unauthorized|forbidden|permission denied|api_key_invalid/i;

function isRetryableStatus(statusCode: number): boolean {
  return statusCode === 429 || (statusCode >= 500 && statusCode < 600);
}

function isAuthStatus(statusCode: number): boolean {
  return statusCode === 401 || statusCode === 403;
}

function classifyProviderError(
  error: unknown,
  visited = new Set<unknown>()
): { transient: boolean; authOrKey: boolean } {
  if (!error || typeof error !== "object") {
    if (typeof error === "string") {
      return {
        transient:
          QUOTA_OR_RATE_LIMIT_RE.test(error) || NETWORK_MESSAGE_RE.test(error),
        authOrKey: AUTH_OR_MISSING_KEY_RE.test(error),
      };
    }
    return { transient: false, authOrKey: false };
  }

  if (visited.has(error)) {
    return { transient: false, authOrKey: false };
  }
  visited.add(error);

  if (LoadAPIKeyError.isInstance(error)) {
    return { transient: false, authOrKey: true };
  }

  if (RetryError.isInstance(error)) {
    const last = classifyProviderError(error.lastError, visited);
    let transient = last.transient;
    let authOrKey = last.authOrKey;
    for (const inner of error.errors) {
      const next = classifyProviderError(inner, visited);
      transient = transient || next.transient;
      authOrKey = authOrKey || next.authOrKey;
    }
    return { transient, authOrKey };
  }

  let transient = false;
  let authOrKey = false;

  if (APICallError.isInstance(error)) {
    if (typeof error.statusCode === "number") {
      if (isRetryableStatus(error.statusCode)) transient = true;
      if (isAuthStatus(error.statusCode)) authOrKey = true;
    }
    if (error.responseBody && QUOTA_OR_RATE_LIMIT_RE.test(error.responseBody)) {
      transient = true;
    }
    if (error.responseBody && AUTH_OR_MISSING_KEY_RE.test(error.responseBody)) {
      authOrKey = true;
    }
  }

  const record = error as Record<string, unknown>;
  const statusCode =
    typeof record.statusCode === "number"
      ? record.statusCode
      : typeof record.status === "number"
        ? record.status
        : undefined;

  if (statusCode !== undefined) {
    if (isRetryableStatus(statusCode)) transient = true;
    if (isAuthStatus(statusCode)) authOrKey = true;
  }

  if (typeof record.code === "string" && NETWORK_ERROR_CODES.has(record.code)) {
    transient = true;
  }

  if (typeof record.name === "string") {
    if (
      record.name === "TimeoutError" ||
      record.name === "AbortError" ||
      record.name === "FetchError"
    ) {
      transient = true;
    }
    if (record.name === "AI_LoadAPIKeyError") {
      authOrKey = true;
    }
  }

  if (typeof record.message === "string") {
    if (
      QUOTA_OR_RATE_LIMIT_RE.test(record.message) ||
      NETWORK_MESSAGE_RE.test(record.message)
    ) {
      transient = true;
    }
    if (AUTH_OR_MISSING_KEY_RE.test(record.message)) {
      authOrKey = true;
    }
  }

  if (typeof record.responseBody === "string") {
    if (QUOTA_OR_RATE_LIMIT_RE.test(record.responseBody)) {
      transient = true;
    }
    if (AUTH_OR_MISSING_KEY_RE.test(record.responseBody)) {
      authOrKey = true;
    }
  }

  if (record.cause !== undefined) {
    const inner = classifyProviderError(record.cause, visited);
    transient = transient || inner.transient;
    authOrKey = authOrKey || inner.authOrKey;
  }

  if (Array.isArray(record.errors)) {
    for (const item of record.errors) {
      const inner = classifyProviderError(item, visited);
      transient = transient || inner.transient;
      authOrKey = authOrKey || inner.authOrKey;
    }
  }

  return { transient, authOrKey };
}

function shouldFallbackToGroq(error: unknown, hasGroqKey: boolean): boolean {
  const { transient, authOrKey } = classifyProviderError(error);
  if (transient) {
    return true;
  }
  if (authOrKey && hasGroqKey) {
    return true;
  }
  return false;
}

/**
 * Generates a schema-validated structured object using Vercel AI SDK 7.
 * Uses Google Gemini as the primary model and automatically falls back once
 * to Groq on HTTP 429, 5xx, quota, network errors, or missing/invalid Gemini
 * API key errors when GROQ_API_KEY is configured.
 */
export async function generateStructured<T extends z.ZodTypeAny>(params: {
  schema: T;
  instructions: string;
  prompt: string;
}): Promise<z.infer<T>> {
  const { schema, instructions, prompt } = params;
  const geminiModelId =
    process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const groqModelId = process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;

  const geminiApiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim();
  const groqApiKey = process.env.GROQ_API_KEY?.trim();
  const groqBaseUrl = process.env.GROQ_BASE_URL?.trim();

  const googleProvider = createGoogleGenerativeAI({
    ...(geminiApiKey ? { apiKey: geminiApiKey } : {}),
  });
  const groqProvider = createGroq({
    ...(groqApiKey ? { apiKey: groqApiKey } : {}),
    ...(groqBaseUrl ? { baseURL: groqBaseUrl } : {}),
  });

  const outputSpec = Output.object({
    schema: schema as unknown as FlexibleSchema<z.infer<T>>,
  });

  const primaryStart = performance.now();
  try {
    const result = await generateText({
      model: googleProvider(geminiModelId),
      instructions,
      prompt,
      output: outputSpec,
    });
    const latencyMs = Math.round(performance.now() - primaryStart);
    console.info(
      `[llm] provider=google model=${geminiModelId} latencyMs=${latencyMs}`
    );
    return result.output;
  } catch (error) {
    if (!shouldFallbackToGroq(error, Boolean(groqApiKey))) {
      throw error;
    }

    const primaryLatencyMs = Math.round(performance.now() - primaryStart);
    console.warn(
      `[llm] provider=google model=${geminiModelId} failed (${primaryLatencyMs}ms); retrying once with provider=groq model=${groqModelId}`,
      error instanceof Error ? error.message : String(error)
    );

    const fallbackStart = performance.now();
    const result = await generateText({
      model: groqProvider(groqModelId),
      instructions,
      prompt,
      output: outputSpec,
    });
    const fallbackLatencyMs = Math.round(performance.now() - fallbackStart);
    console.info(
      `[llm] provider=groq model=${groqModelId} latencyMs=${fallbackLatencyMs}`
    );
    return result.output;
  }
}
