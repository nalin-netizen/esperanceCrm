/**
 * Bounded in-memory TTL cache strictly for non-sensitive, shared global
 * reference data (e.g., working calendar overrides, published service
 * catalogue, terms templates, application settings).
 *
 * SECURITY: Never cache user-scoped, role-scoped, private HR, lead, client,
 * deal, notification, or audit records here. Every mutation to a cached table
 * MUST call `invalidateRefCache(prefix)`.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_ENTRIES = 100;

type RefCacheGlobals = {
  __eosRefCache?: Map<string, CacheEntry<unknown>>;
};

function getStore(): Map<string, CacheEntry<unknown>> {
  const g = globalThis as typeof globalThis & RefCacheGlobals;
  if (!g.__eosRefCache) {
    g.__eosRefCache = new Map<string, CacheEntry<unknown>>();
  }
  return g.__eosRefCache;
}

export async function cachedRefValue<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  // Test environments mutate mock databases per case; disable cross-call caching
  // under Vitest so test cases always stay isolated and deterministic.
  if (process.env.VITEST) {
    return loader();
  }

  const store = getStore();
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }

  const value = await loader();
  if (store.size >= MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) store.delete(oldestKey);
  }
  store.set(key, { value, expiresAt: now + ttlMs });
  return value;
}

export function invalidateRefCache(prefix: string): void {
  const store = getStore();
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}
