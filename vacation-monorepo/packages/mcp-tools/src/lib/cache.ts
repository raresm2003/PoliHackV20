import { Redis } from "@upstash/redis";

let redis: Redis | null | undefined;

function getRedis(): Redis | null {
  if (redis !== undefined) return redis;

  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url?.trim() && token?.trim()) {
    try {
      redis = Redis.fromEnv();
      return redis;
    } catch {
      // Use the same fallback for invalid Redis configuration.
    }
  }

  redis = null;
  console.warn("Upstash Redis is unavailable. Running without cache.");
  return redis;
}

function hasData(value: unknown): boolean {
  if (value == null || value instanceof Error) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
}

export function withRedisCache<TInput, TOutput>({
  namespace,
  ttlSeconds = 900,
  keyBuilder,
  fn,
}: {
  namespace: string;
  ttlSeconds?: number;
  keyBuilder: (input: TInput) => string;
  fn: (input: TInput) => Promise<TOutput>;
}): (input: TInput) => Promise<{ data: TOutput; cached: boolean; latencyMs: number }> {
  return async (input) => {
    const start = performance.now();
    const client = getRedis();
    if (!client) {
      return { data: await fn(input), cached: false, latencyMs: performance.now() - start };
    }

    const key = `${namespace}:${keyBuilder(input)}`;
    try {
      const cached = await client.get<{ data: TOutput }>(key);
      if (cached && hasData(cached.data)) {
        return { data: cached.data, cached: true, latencyMs: performance.now() - start };
      }
    } catch {
      // A cache read failure is a cache miss.
    }

    const data = await fn(input);
    if (hasData(data)) {
      try {
        // The envelope preserves scalar JSON types, including numeric strings.
        await client.set(key, { data }, { ex: ttlSeconds });
      } catch {
        // The upstream result is still available if the cache write fails.
      }
    }

    return { data, cached: false, latencyMs: performance.now() - start };
  };
}
