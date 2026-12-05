import { google } from "@ai-sdk/google";
import { groq } from "@ai-sdk/groq";
import { APICallError, Output, RetryError, generateText, type FlexibleSchema } from "ai";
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

function isRetryableProviderError(
  error: unknown,
  visited = new Set<unknown>()
): boolean {
  if (!error || typeof error !== "object") {
    return typeof error === "string"
      ? QUOTA_OR_RATE_LIMIT_RE.test(error) || NETWORK_MESSAGE_RE.test(error)
      : false;
  }

  if (visited.has(error)) {
    return false;
  }
  visited.add(error);

  if (RetryError.isInstance(error)) {
    if (isRetryableProviderError(error.lastError, visited)) {
      return true;
    }
    return error.errors.some((inner) => isRetryableProviderError(inner, visited));
  }

  if (APICallError.isInstance(error)) {
    if (error.statusCode === 429) {
      return true;
    }
    if (
      error.responseBody &&
      QUOTA_OR_RATE_LIMIT_RE.test(error.responseBody)
    ) {
      return true;
    }
  }

  const record = error as Record<string, unknown>;
  const statusCode =
    typeof record.statusCode === "number"
      ? record.statusCode
      : typeof record.status === "number"
        ? record.status
        : undefined;

  if (statusCode === 429) {
    return true;
  }

  if (typeof record.code === "string" && NETWORK_ERROR_CODES.has(record.code)) {
    return true;
  }

  if (
    typeof record.name === "string" &&
    (record.name === "TimeoutError" ||
      record.name === "AbortError" ||
      record.name === "FetchError")
  ) {
    return true;
  }

  if (typeof record.message === "string") {
    if (
      QUOTA_OR_RATE_LIMIT_RE.test(record.message) ||
      NETWORK_MESSAGE_RE.test(record.message)
    ) {
      return true;
    }
  }

  if (typeof record.responseBody === "string" && QUOTA_OR_RATE_LIMIT_RE.test(record.responseBody)) {
    return true;
  }

  if (record.cause !== undefined && isRetryableProviderError(record.cause, visited)) {
    return true;
  }

  if (Array.isArray(record.errors)) {
    return record.errors.some((inner) => isRetryableProviderError(inner, visited));
  }

  return false;
}

/**
 * Generates a schema-validated structured object using Vercel AI SDK 7.
 * Uses Google Gemini as the primary model and automatically falls back once
 * to Groq on HTTP 429, quota, or network errors.
 */
export async function generateStructured<T extends z.ZodTypeAny>(params: {
  schema: T;
  instructions: string;
  prompt: string;
}): Promise<z.infer<T>> {
  const { schema, instructions, prompt } = params;
  const geminiModelId = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const groqModelId = process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
  const outputSpec = Output.object({
    schema: schema as unknown as FlexibleSchema<z.infer<T>>,
  });

  const primaryStart = performance.now();
  try {
    const result = await generateText({
      model: google(geminiModelId),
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
    if (!isRetryableProviderError(error)) {
      throw error;
    }

    const primaryLatencyMs = Math.round(performance.now() - primaryStart);
    console.warn(
      `[llm] provider=google model=${geminiModelId} failed (${primaryLatencyMs}ms); retrying once with provider=groq model=${groqModelId}`,
      error instanceof Error ? error.message : String(error)
    );

    const fallbackStart = performance.now();
    const result = await generateText({
      model: groq(groqModelId),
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
